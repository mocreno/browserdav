import {act, renderHook} from '@testing-library/react'
import {expect, test} from 'vitest'

import {registerServiceWorker, useNewVersionWaiting} from './registration'

test('a part of the code that no longer loads offers the newer version', () => {
  registerServiceWorker()
  const {result} = renderHook(() => useNewVersionWaiting())
  expect(result.current).toBe(false)
  act(() => {
    dispatchEvent(new Event('vite:preloadError', {cancelable: true}))
  })
  expect(result.current).toBe(true)
})
