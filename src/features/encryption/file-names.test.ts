// @vitest-environment node
import {expect, test} from 'vitest'

import {
  ENCRYPTED_NAME_SUFFIX,
  encryptName,
  MAX_ENCRYPTED_NAME_BYTES,
  MAX_NAME_BYTES,
  nameProblem,
  readStoredName,
} from './file-names'

const randomKey = () =>
  crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, [
    'encrypt',
    'decrypt',
  ])

test('an encrypted name reads back with its key and hides the original', async () => {
  const key = await randomKey()
  const stored = await encryptName(key, 'Договор «черновик».pdf')

  expect(stored).toMatch(/^[A-Za-z0-9_-]+\.encrypted$/)
  expect(stored).not.toContain('pdf')
  expect(await readStoredName(key, stored)).toEqual({
    kind: 'decrypted',
    name: 'Договор «черновик».pdf',
  })
})

test('without a key an encrypted name is known for one and stays closed', async () => {
  const stored = await encryptName(await randomKey(), 'письмо.txt')

  expect(await readStoredName(null, stored)).toEqual({kind: 'encrypted'})
  expect(await readStoredName(null, 'письмо.txt')).toEqual({
    kind: 'plain',
    name: 'письмо.txt',
  })
})

test('the same name encrypts differently every time', async () => {
  const key = await randomKey()
  expect(await encryptName(key, 'a.txt')).not.toBe(
    await encryptName(key, 'a.txt'),
  )
})

test('another key and a damaged name stay encrypted', async () => {
  const key = await randomKey()
  const stored = await encryptName(key, 'письмо.txt')
  const otherKey = await randomKey()
  const middle = Math.floor(stored.length / 2)
  const damaged =
    stored.slice(0, middle) +
    (stored[middle] === 'A' ? 'B' : 'A') +
    stored.slice(middle + 1)

  expect(await readStoredName(otherKey, stored)).toEqual({kind: 'encrypted'})
  expect(await readStoredName(key, damaged)).toEqual({kind: 'encrypted'})
})

test('the suffix on a name that cannot be a ciphertext is a plain file of another program', async () => {
  const key = await randomKey()
  for (const name of [
    `отчёт${ENCRYPTED_NAME_SUFFIX}`,
    `abc${ENCRYPTED_NAME_SUFFIX}`,
    // 4n + 1 characters are no base64 at all.
    `a${ENCRYPTED_NAME_SUFFIX}`,
    `notes${ENCRYPTED_NAME_SUFFIX}`,
    `${'A'.repeat(41)}${ENCRYPTED_NAME_SUFFIX}`,
    // Base64, but not an IV, whole buckets and a tag: 42 and 28 bytes.
    `${'A'.repeat(56)}${ENCRYPTED_NAME_SUFFIX}`,
    `${'A'.repeat(38)}${ENCRYPTED_NAME_SUFFIX}`,
  ]) {
    expect(await readStoredName(key, name)).toEqual({kind: 'plain', name})
    expect(await readStoredName(null, name)).toEqual({kind: 'plain', name})
  }
})

test('a name without the suffix is a plain file of another program', async () => {
  const key = await randomKey()
  expect(await readStoredName(key, 'IMG_0001.JPG')).toEqual({
    kind: 'plain',
    name: 'IMG_0001.JPG',
  })
})

test('the longest allowed name still fits 250 bytes once encrypted, one byte more does not', async () => {
  const key = await randomKey()
  const longest = 'a'.repeat(MAX_ENCRYPTED_NAME_BYTES)
  const stored = await encryptName(key, longest)
  expect(MAX_NAME_BYTES).toBe(250)
  expect(MAX_ENCRYPTED_NAME_BYTES).toBe(144)
  expect(stored.length).toBeLessThanOrEqual(MAX_NAME_BYTES)
  const tooLong = await encryptName(key, `${longest}a`)
  expect(tooLong.length).toBeGreaterThan(MAX_NAME_BYTES)
  expect(nameProblem(longest, {encrypted: true})).toBeNull()
  expect(nameProblem(`${longest}a`, {encrypted: true})).toMatch(/длинное/)
})

test('the server sees only the bucket of a name length, 16 bytes wide', async () => {
  const key = await randomKey()
  const storedLength = async (bytes: number) =>
    (await encryptName(key, 'x'.repeat(bytes))).length
  const lengths = await Promise.all(
    Array.from({length: 48}, (_, index) => storedLength(index + 1)),
  )
  expect(new Set(lengths.slice(0, 16)).size).toBe(1)
  expect(new Set(lengths.slice(16, 32)).size).toBe(1)
  expect(new Set(lengths).size).toBe(3)
  const name = 'Отчёт за 2026.pdf'
  expect(await readStoredName(key, await encryptName(key, name))).toEqual({
    kind: 'decrypted',
    name,
  })
})

test('a name in decomposed letters is encrypted as the same name in NFC', async () => {
  const key = await randomKey()
  const composed = 'Йод и ёлка.txt'
  const decomposed = composed.normalize('NFD')
  expect(decomposed).not.toBe(composed)
  expect(await readStoredName(key, await encryptName(key, decomposed))).toEqual(
    {kind: 'decrypted', name: composed},
  )
  // Counted as it will be encrypted: NFC is shorter.
  const letters = 'й'.repeat(MAX_ENCRYPTED_NAME_BYTES / 2)
  expect(nameProblem(letters.normalize('NFD'), {encrypted: true})).toBeNull()
})

test('names follow the common server rules, Cyrillic counted in bytes', () => {
  expect(nameProblem('', {encrypted: false})).toBe('Введите имя')
  expect(nameProblem('..', {encrypted: false})).toMatch(/«\.»/)
  expect(nameProblem('a/b', {encrypted: false})).toMatch(/«\/»/)
  expect(nameProblem('a\\b', {encrypted: true})).toMatch(/«\\»/)
  expect(nameProblem('a\tb', {encrypted: false})).toMatch(/служебные/)
  expect(nameProblem('я'.repeat(125), {encrypted: false})).toBeNull()
  expect(nameProblem('я'.repeat(126), {encrypted: false})).toMatch(/длинное/)
  expect(nameProblem('я'.repeat(72), {encrypted: true})).toBeNull()
  expect(nameProblem('я'.repeat(73), {encrypted: true})).toMatch(/длинное/)
})
