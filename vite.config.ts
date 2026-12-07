import {fileURLToPath} from 'node:url'

import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import {tanstackRouter} from '@tanstack/router-plugin/vite'
import react, {reactCompilerPreset} from '@vitejs/plugin-react'
import {loadEnv, type ProxyOptions} from 'vite'
import {defineConfig} from 'vitest/config'

import {pwa} from './scripts/pwa-plugin.ts'

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export const resolveAlias = {'@': fromHere('./src')}

/**
 * `DAV_PROXY=<URL of a WebDAV folder>`: the dev server answers that path on
 * its own origin and passes it to the server, for servers that send no CORS
 * headers. MOVE names its `Destination` on the dev server; the server must
 * see its own origin there.
 */
function davProxy(folderUrl: string): Record<string, ProxyOptions> {
  const target = new URL(folderUrl)
  if (target.pathname === '/')
    throw new Error(
      'DAV_PROXY must be a folder below the root: the app is at /',
    )
  return {
    [target.pathname.replace(/\/?$/, '/')]: {
      target: target.origin,
      changeOrigin: true,
      configure: proxy => {
        proxy.on('proxyReq', request => {
          const destination = request.getHeader('destination')
          if (typeof destination === 'string')
            request.setHeader(
              'destination',
              target.origin + new URL(destination).pathname,
            )
        })
      },
    },
  }
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxy = env.DAV_PROXY ? davProxy(env.DAV_PROXY) : undefined
  const port = Number(env.PORT ?? 5175)

  return {
    // VITE_BASE: the path the build is served under, e.g. `/files/`.
    base: env.VITE_BASE ?? '/',
    plugins: [
      tanstackRouter({target: 'react', autoCodeSplitting: true}),
      react(),
      babel({presets: [reactCompilerPreset()]}),
      tailwindcss(),
      pwa({hashHistory: env.VITE_HASH_HISTORY === '1'}),
    ],
    resolve: {alias: resolveAlias},
    server: {port, proxy},
    preview: {port, proxy},
    test: {
      env: {TZ: 'Asia/Tbilisi'},
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      restoreMocks: true,
      // Megabytes through WebCrypto and ZIP take long on a slow machine.
      testTimeout: 30_000,
      include: ['src/**/*.test.{ts,tsx}'],
    },
  }
})
