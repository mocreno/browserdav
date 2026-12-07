import {atom, getDefaultStore, useAtomValue} from 'jotai'

const newVersionWaitingAtom = atom(false)

let registration: ServiceWorkerRegistration | undefined
let reloadWhenTakenOver = false

/** The build a worker carries, asked over a port of its own. */
function buildOf(worker: ServiceWorker): Promise<string> {
  const {port1, port2} = new MessageChannel()
  worker.postMessage('build', [port2])
  return new Promise(resolve => {
    port1.onmessage = event => resolve(String(event.data))
  })
}

async function register(pageBuild: string): Promise<void> {
  const registered = await navigator.serviceWorker.register(
    `${import.meta.env.BASE_URL}sw.js`,
  )
  registration = registered
  const installed = async (worker: ServiceWorker) => {
    if (!registered.active) return
    if ((await buildOf(worker)) === pageBuild) worker.postMessage('take-over')
    else getDefaultStore().set(newVersionWaitingAtom, true)
  }
  const follow = (worker: ServiceWorker | null) => {
    if (worker?.state === 'installed') void installed(worker)
    else
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') void installed(worker)
      })
  }
  follow(registered.waiting)
  follow(registered.installing)
  registered.addEventListener('updatefound', () =>
    follow(registered.installing),
  )
}

/**
 * Registers `sw.js` of the build this page belongs to. Only a build has one:
 * it marks its page with `<meta name="app-build">`; `vite dev` and tests do
 * not. The page never reloads by itself: an upload may be running.
 *
 *     a worker has installed ─┬ no worker before it (first visit) → takes the page by itself
 *                             ├ of this page's build (the page came from the network) → takes over quietly
 *                             └ of a newer build → useNewVersionWaiting() turns true
 *     a part of this page's code does not load (`vite:preloadError`) → useNewVersionWaiting() turns true
 */
export function registerServiceWorker(): void {
  // A screen's code or the key derivation loads when first needed. Gone from
  // the host, a newer build has replaced this page's: offer it.
  addEventListener('vite:preloadError', () =>
    getDefaultStore().set(newVersionWaitingAtom, true),
  )
  const pageBuild = document.querySelector<HTMLMetaElement>(
    'meta[name="app-build"]',
  )?.content
  if (!pageBuild || !('serviceWorker' in navigator)) return

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadWhenTakenOver) location.reload()
  })
  // After the page's own files: the worker downloads them all once more.
  addEventListener('load', () => void register(pageBuild), {once: true})
  // A tab left open for days looks for a newer build whenever it is back in view.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return
    registration?.update().catch((error: unknown) => {
      // The network went away during the look: the next one will do.
      if (!(error instanceof TypeError)) throw error
    })
  })
}

/** A newer version of the app than this page is ready: offer `applyNewVersion`. */
export const useNewVersionWaiting = () => useAtomValue(newVersionWaitingAtom)

/**
 * Switches to the newer version: its worker takes over, then the page
 * reloads. Only on the person's request — a running upload would stop.
 */
export function applyNewVersion(): void {
  const waiting = registration?.waiting
  // Another tab has switched already: the newer worker is in charge.
  if (!waiting) return location.reload()
  reloadWhenTakenOver = true
  waiting.postMessage('take-over')
}
