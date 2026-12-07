import {expect, test} from 'vitest'

import {formatMomentDate, fromHttpDate} from './time'

// vitest runs with TZ=Asia/Tbilisi (UTC+4): the reader's clock is not UTC.

test('a server moment shows as the date on the reader clock', () => {
  expect(formatMomentDate('2026-10-12T21:05:28Z')).toBe('13.10.2026')
})

test('an HTTP date becomes the same moment; a broken one is no date', () => {
  expect(fromHttpDate('Tue, 24 Nov 2026 11:44:15 GMT')).toBe(
    '2026-11-24T11:44:15.000Z',
  )
  expect(fromHttpDate('yesterday')).toBeNull()
})
