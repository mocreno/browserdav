import {createHash} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'
import {dirname, join, relative, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

import {build, type Plugin, type ResolvedConfig, type Rolldown} from 'vite'

import {PRODUCT_NAME} from '../src/product.ts'
import {appColors} from './app-colors.ts'

const workerEntry = fileURLToPath(
  new URL('../src/pwa/worker/service-worker.ts', import.meta.url),
)
export const WORKER_FILE = 'sw.js'
const MANIFEST_FILE = 'manifest.webmanifest'

/**
 * The web app manifest. Every URL is relative to the manifest, so the build
 * works under any `VITE_BASE`.
 */
function webAppManifest(hashHistory: boolean) {
  return {
    id: './',
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    description: 'Файлы в папке на сервере WebDAV.',
    lang: 'ru',
    dir: 'ltr',
    // With hash routes the server may know files only, not a folder's index.
    start_url: hashHistory ? './index.html' : './',
    scope: './',
    display: 'standalone',
    theme_color: appColors.theme,
    background_color: appColors.background,
    icons: [
      {src: 'icon-192.png', sizes: '192x192', type: 'image/png'},
      {src: 'icon-512.png', sizes: '512x512', type: 'image/png'},
      {
        src: 'icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {src: 'icon.svg', sizes: 'any', type: 'image/svg+xml'},
    ],
  }
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile())
    .map(entry => relative(dir, join(entry.parentPath, entry.name)))
    .map(path => path.split(sep).join('/'))
}

/** The worker, bundled on its own into one classic script. */
async function bundleWorker(
  config: ResolvedConfig,
  appBuild: {version: string; files: string[]},
): Promise<string> {
  const result = await build({
    configFile: false,
    root: config.root,
    mode: config.mode,
    logLevel: 'warn',
    publicDir: false,
    define: {__APP_BUILD__: JSON.stringify(appBuild)},
    build: {
      write: false,
      minify: config.build.minify,
      lib: {
        entry: workerEntry,
        formats: ['iife'],
        name: 'serviceWorker',
        fileName: () => WORKER_FILE,
      },
    },
  })
  // A library build gives a list of outputs, one per format.
  const [iife] = result as Rolldown.RolldownOutput[]
  return iife!.output[0].code
}

/**
 * Makes a build an installable app that opens offline: the manifest and
 * `theme-color` in index.html, `manifest.webmanifest`, and `sw.js` with the
 * list of every output (`src/pwa/worker`). The build's version — a hash of
 * the outputs — goes into the worker and into `<meta name="app-build">`, by
 * which the page knows a newer build (src/pwa/registration.ts). Not in
 * `vite dev`: no worker there.
 */
export function pwa({hashHistory}: {hashHistory: boolean}): Plugin {
  let config: ResolvedConfig
  return {
    name: 'pwa',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved
    },
    buildStart() {
      // `vite build --watch` rebuilds the worker when its sources change.
      for (const name of readdirSync(dirname(workerEntry)))
        this.addWatchFile(join(dirname(workerEntry), name))
    },
    transformIndexHtml: () => [
      {
        tag: 'link',
        attrs: {rel: 'manifest', href: `${config.base}${MANIFEST_FILE}`},
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: {name: 'theme-color', content: appColors.theme},
        injectTo: 'head',
      },
    ],
    async generateBundle(_options, bundle) {
      const manifest = JSON.stringify(webAppManifest(hashHistory), null, 2)
      this.emitFile({type: 'asset', fileName: MANIFEST_FILE, source: manifest})

      // Every file the build writes, but the worker itself and source maps.
      const outputs = new Map<string, string | Uint8Array>()
      for (const file of Object.values(bundle))
        outputs.set(
          file.fileName,
          file.type === 'chunk' ? file.code : file.source,
        )
      if (config.build.copyPublicDir && config.publicDir)
        for (const name of filesUnder(config.publicDir))
          outputs.set(name, readFileSync(join(config.publicDir, name)))
      outputs.set(MANIFEST_FILE, manifest)
      const files = [...outputs.keys()]
        .filter(name => !name.endsWith('.map'))
        .sort()

      const hash = createHash('sha256')
      for (const name of files) hash.update(name).update(outputs.get(name)!)
      const version = hash.digest('hex').slice(0, 16)

      this.emitFile({
        type: 'asset',
        fileName: WORKER_FILE,
        source: await bundleWorker(config, {version, files}),
      })

      const html = bundle['index.html'] as Rolldown.OutputAsset
      html.source = String(html.source).replace(
        '</head>',
        `  <meta name="app-build" content="${version}">\n  </head>`,
      )
    },
  }
}
