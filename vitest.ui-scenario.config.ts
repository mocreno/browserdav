import {defineConfig} from 'vitest/config'

import {scenarioPageUrl} from './scripts/scenario-server.ts'
import {resolveAlias} from './vite.config.ts'

/**
 * The real app rendered in jsdom against a live WebDAV server
 * (`npm run ui-scenario`, README). fetch is Node's and checks no CORS.
 */
export default defineConfig({
  resolve: {alias: resolveAlias},
  test: {
    include: ['scripts/*.ui-scenario.tsx'],
    environment: 'jsdom',
    environmentOptions: {jsdom: {url: scenarioPageUrl()}},
    setupFiles: ['./src/test/setup.ts', './scripts/jsdom-gaps.ts'],
    testTimeout: 600_000,
  },
})
