import {expect, test} from 'vitest'

import {
  generateSeedPhrase,
  isFarEnough,
  joinSeedParts,
  splitSeedParts,
} from './seed-phrase'

test('a generated phrase is 8 hex parts of 8 and differs every time', async () => {
  const points = [{x: 1, y: 2, t: 3}]
  const first = await generateSeedPhrase(points)
  expect(first).toMatch(/^([0-9a-f]{8} ){7}[0-9a-f]{8}$/)
  expect(await generateSeedPhrase(points)).not.toBe(first)
})

test('pasted phrase with stray whitespace splits back into the same parts', () => {
  const phrase =
    '01234567 89abcdef 01234567 89abcdef 01234567 89abcdef 01234567 89abcdef'
  const parts = splitSeedParts(` ${phrase.replace(/ /g, '\n')} `)
  expect(joinSeedParts(parts)).toBe(phrase)
})

test('a phrase copied from paper in capitals joins into the generated form', () => {
  const parts = splitSeedParts(
    '01234567 89ABCDEF 01234567 89abcdef 01234567 89ABCDEF 01234567 89abcdef',
  )
  expect(joinSeedParts(parts)).toBe(
    '01234567 89abcdef 01234567 89abcdef 01234567 89abcdef 01234567 89abcdef',
  )
})

test('pointer jitter shorter than the minimum distance is not entropy', () => {
  expect(isFarEnough(undefined, {x: 0, y: 0, t: 0})).toBe(true)
  expect(isFarEnough({x: 0, y: 0, t: 0}, {x: 3, y: 4, t: 1})).toBe(false)
  expect(isFarEnough({x: 0, y: 0, t: 0}, {x: 6, y: 8, t: 1})).toBe(true)
})
