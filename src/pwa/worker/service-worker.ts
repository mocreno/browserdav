/**
 * The service worker, `sw.js` beside index.html: keeps this build's own
 * outputs so the app opens with no network. The build
 * (scripts/pwa-plugin.ts) puts the list of outputs into `__APP_BUILD__`.
 * Imports only what the worker alone uses: it is bundled on its own.
 *
 *     install  → this build's outputs into a cache of their own, none stored as a redirect
 *     activate → caches of this app's older builds removed; open pages taken
 *     fetch ─┬ not an output of this build → untouched, the browser fetches it
 *            ├ the shell → the network; with no network, the cached one
 *            └ another output → the cache; missing there, the network
 *     message ─┬ 'build' → this build's version, to the port sent along
 *              └ 'take-over' → stops waiting for the old pages to close
 */
import {appFilesOf, appRequestOf, fillBuildCache} from './app-request'

declare const __APP_BUILD__: {version: string; files: string[]}
const appBuild = __APP_BUILD__

// The worker globals the DOM typings lack, as far as this file uses them.
type ExtendableEvent = Event & {waitUntil(promise: Promise<unknown>): void}
type FetchEvent = ExtendableEvent & {
  request: Request
  respondWith(response: Promise<Response>): void
}
type WorkerMessageEvent = ExtendableEvent & {
  data: unknown
  ports: readonly MessagePort[]
}
const worker = self as unknown as {
  location: Location
  registration: {scope: string}
  clients: {claim(): Promise<void>}
  skipWaiting(): Promise<void>
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: ExtendableEvent) => void,
  ): void
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void
  addEventListener(
    type: 'message',
    listener: (event: WorkerMessageEvent) => void,
  ): void
}

const app = appFilesOf(worker.location.href, appBuild.files)
// Caches belong to the origin: another app or another copy of this one under
// another path may keep its own there. Ours start with the scope.
const cachePrefix = `${worker.registration.scope}#`
const cacheName = cachePrefix + appBuild.version

worker.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then(cache =>
        fillBuildCache(cache, app.files, request => fetch(request)),
      ),
  )
})

worker.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(cachePrefix) && name !== cacheName)
          await caches.delete(name)
      await worker.clients.claim()
    })(),
  )
})

async function fromCache(key: string): Promise<Response | undefined> {
  return (await caches.open(cacheName)).match(key)
}

async function networkFirst(request: Request, key: string): Promise<Response> {
  try {
    return await fetch(request)
  } catch (error) {
    // No network: the shell of this build. Missing it, as with no worker.
    const cached = error instanceof TypeError && (await fromCache(key))
    if (cached) return cached
    throw error
  }
}

async function cacheFirst(request: Request, key: string): Promise<Response> {
  return (await fromCache(key)) ?? fetch(request)
}

// Only a plain GET of this build's own outputs. WebDAV may share the origin
// and even the path: its requests (other methods, `Authorization`) and
// anything else go to the network untouched and never into a cache.
worker.addEventListener('fetch', event => {
  const own = appRequestOf(event.request, app)
  if (!own) return
  event.respondWith(
    own.kind === 'shell'
      ? networkFirst(event.request, own.cacheKey)
      : cacheFirst(event.request, own.cacheKey),
  )
})

worker.addEventListener('message', event => {
  if (event.data === 'build') event.ports[0]?.postMessage(appBuild.version)
  if (event.data === 'take-over') event.waitUntil(worker.skipWaiting())
})
