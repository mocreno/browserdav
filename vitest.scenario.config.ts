import {defineConfig} from 'vitest/config'

import {scenarioPageUrl} from './scripts/scenario-server.ts'
import {resolveAlias} from './vite.config.ts'

/**
 * The end-to-end run against a live WebDAV server (`npm run scenario`,
 * README). jsdom gives the browser's XHR, DOMParser and `location`; fetch,
 * streams and WebCrypto are Node's.
 */
export default defineConfig({
  resolve: {alias: resolveAlias},
  test: {
    include: ['scripts/*.scenario.ts'],
    environment: 'jsdom',
    environmentOptions: {jsdom: {url: scenarioPageUrl()}},
    testTimeout: 600_000,
  },
})
