import {act, renderHook} from '@testing-library/react'
import {afterEach, beforeEach, expect, test, vi} from 'vitest'

import {LOADING_DELAY_MS, useDelayPassed} from './use-delay-passed'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('turns true only once the delay has passed', () => {
  const {result} = renderHook(() => useDelayPassed())
  act(() => {
    vi.advanceTimersByTime(LOADING_DELAY_MS - 1)
  })
  expect(result.current).toBe(false)

  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(result.current).toBe(true)
})
