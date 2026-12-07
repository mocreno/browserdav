import {readFileSync} from 'node:fs'

import {afterEach, expect, vi} from 'vitest'

// What jsdom lacks and a browser has. Only the environment is filled in:
// the app's own modules run as they are.

// Sonner asks for the colour scheme; Radix measures elements.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
// Argon2's bundle sees Node and reads its WASM from a path that only exists
// beside a page; the same bytes are handed to it the Emscripten way.
Object.assign(window, {
  Module: {
    wasmBinary: readFileSync('node_modules/argon2-browser/dist/argon2.wasm'),
  },
})
// Radix menus capture the pointer and scroll the highlighted item into view.
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
Element.prototype.scrollIntoView ??= () => {}
// The router restores scroll positions.
window.scrollTo = () => {}
// jsdom has no canvas: the phrase generator draws dots on it.
HTMLCanvasElement.prototype.getContext = () => null

// A browser gives every file its path in the chosen folder (empty outside
// one) and has a picker of a whole folder.
Object.defineProperty(File.prototype, 'webkitRelativePath', {
  get: () => '',
  configurable: true,
})
Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', {
  value: false,
  writable: true,
})

/** Files the app handed to the person: what `saveFileToDisk` gave the browser. */
export const savedFiles: {name: string; file: Blob}[] = []
const urls = new Map<string, Blob>()
URL.createObjectURL = (blob: Blob) => {
  const url = `blob:saved/${urls.size}`
  urls.set(url, blob)
  return url
}
URL.revokeObjectURL = () => {}
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
  const blob = urls.get(this.href)
  if (blob) savedFiles.push({name: this.download, file: blob})
}

// Any console.error or unhandled rejection fails the run.
const problems: string[] = []
const originalError = console.error
console.error = (...args: unknown[]) => {
  problems.push(args.map(String).join(' ').slice(0, 500))
  originalError(...args)
}
window.addEventListener('error', event =>
  problems.push(`error: ${event.message}`),
)
window.addEventListener('unhandledrejection', event =>
  problems.push(`unhandled rejection: ${String(event.reason)}`),
)
process.on('unhandledRejection', reason =>
  problems.push(`unhandled rejection: ${String(reason)}`),
)

afterEach(() => {
  expect(problems).toEqual([])
  vi.useRealTimers()
})
