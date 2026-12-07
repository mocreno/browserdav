// @vitest-environment node
import {expect, test, vi} from 'vitest'

import {gatherBlob} from '@/lib/streams'

import {
  decryptFilePieces,
  decryptText,
  deriveMasterKey,
  encryptedFileSize,
  encryptFileChunks,
  encryptText,
  FILE_CHUNK_BYTES,
  fromBase64,
  toUrlSafeBase64,
} from './crypto'

// The browser bundle cannot load its WASM in Node; the package's Node build
// runs the same Argon2 and reads the WASM from disk when fetch is absent.
vi.stubGlobal('fetch', undefined)
vi.mock(
  'argon2-browser/dist/argon2-bundled.min.js',
  () => import('argon2-browser'),
)

const phrase = '01234567 89abcdef 01234567 89abcdef'
// Encrypted under KDF_VERSION 1 with the key of the phrase above and
// iv = 0..11: a changed parameter of the scheme fails here instead of locking
// existing files.
const fixedIv = toUrlSafeBase64(Uint8Array.from({length: 12}, (_, i) => i))
const ciphertexts = [
  [
    'QBFwuALxnF5JPWA9v0sJs4pRuhLzmIDhsfMBRAXUWZG73N0xzynbq43ahQ==',
    'Список покупок',
  ],
  ['QC5xhQPOnE5IAZ7z5+9Tv/JMyjZcly1NfbdHU4Ks', 'Отчёт.txt'],
  [
    '65LUfqIsb+W799X/67TGD1XobuENt1AOYN9lLsWt3HJE8rVlHQ==',
    '{"type":"text/plain"}',
  ],
]

test(
  'the phrase decrypts data encrypted under KDF_VERSION 1',
  {timeout: 30_000},
  async () => {
    const key = await deriveMasterKey(phrase)
    for (const [ciphertext, plaintext] of ciphertexts) {
      expect(await decryptText(key, fixedIv, ciphertext!)).toBe(plaintext)
    }
    expect((key.algorithm as AesKeyAlgorithm).length).toBe(256)
    expect(key.extractable).toBe(false)
  },
)

test(
  'a password typed with decomposed letters gives the same key',
  {timeout: 30_000},
  async () => {
    const composed = 'ёжик в тумане'
    const encrypted = await encryptText(
      await deriveMasterKey(composed.normalize('NFD')),
      'проверка',
    )
    expect(
      await decryptText(
        await deriveMasterKey(composed),
        toUrlSafeBase64(encrypted.iv),
        toUrlSafeBase64(encrypted.data),
      ),
    ).toBe('проверка')
  },
)

test('another phrase cannot decrypt the data', {timeout: 30_000}, async () => {
  const key = await deriveMasterKey(phrase.replace('0', '1'))
  await expect(decryptText(key, fixedIv, ciphertexts[1]![0]!)).rejects.toThrow()
})

test(
  'text survives an encrypt/decrypt round trip through URL-safe base64',
  {timeout: 30_000},
  async () => {
    const key = await deriveMasterKey(phrase)
    const {iv, data} = await encryptText(key, 'roundtrip ✓')
    expect(iv).toHaveLength(12)
    expect(
      await decryptText(key, toUrlSafeBase64(iv), toUrlSafeBase64(data)),
    ).toBe('roundtrip ✓')
  },
)

test('fromBase64 reads both standard and URL-safe alphabets', () => {
  const bytes = Uint8Array.from([251, 255, 191, 0])
  expect(fromBase64(toUrlSafeBase64(bytes))).toEqual(bytes)
  expect(fromBase64(btoa(String.fromCharCode(...bytes)))).toEqual(bytes)
})

const randomKey = () =>
  crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, [
    'encrypt',
    'decrypt',
  ])

async function encryptFile(
  key: CryptoKey,
  iv: Uint8Array,
  content: Uint8Array<ArrayBuffer>,
) {
  const pieces: Uint8Array[] = []
  for await (const piece of encryptFileChunks(key, iv, new Blob([content])))
    pieces.push(piece)
  return pieces
}

/** The ciphertext as the network delivers it: in slices unrelated to the pieces. */
function delivered(pieces: Uint8Array[]): ReadableStream<Uint8Array> {
  const bytes = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0))
  let offset = 0
  for (const piece of pieces) {
    bytes.set(piece, offset)
    offset += piece.length
  }
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(sent, sent + 100_003))
      sent += 100_003
    },
  })
}

test.each([0, 5, FILE_CHUNK_BYTES, FILE_CHUNK_BYTES * 2.5])(
  'a file of %i bytes survives piecewise encryption and streamed decryption',
  async size => {
    const key = await randomKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const content = Uint8Array.from({length: size}, (_, i) => i % 251)

    const pieces = await encryptFile(key, iv, content)
    expect(pieces.reduce((sum, p) => sum + p.length, 0)).toBe(
      encryptedFileSize(size),
    )

    const decrypted = await gatherBlob(
      decryptFilePieces(key, iv, delivered(pieces)),
    )
    expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(content)
  },
)

test('a file with pieces swapped or the last piece cut off does not decrypt', async () => {
  const key = await randomKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const [first, second, third] = await encryptFile(
    key,
    iv,
    new Uint8Array(FILE_CHUNK_BYTES * 2 + 1),
  )

  await expect(
    gatherBlob(
      decryptFilePieces(key, iv, delivered([second!, first!, third!])),
    ),
  ).rejects.toThrow()
  await expect(
    gatherBlob(decryptFilePieces(key, iv, delivered([first!, second!]))),
  ).rejects.toThrow()
})

test(
  'file content encrypted under KDF_VERSION 1 still decrypts',
  {timeout: 30_000},
  async () => {
    const key = await deriveMasterKey(phrase)
    const ciphertext = fromBase64(
      'QBFwuALxnF5JPWA9v0sJs4pRuhLzmIDhsfMBuBogHfAOq1My6mIQHQHvgQ',
    )
    const decrypted = await gatherBlob(
      decryptFilePieces(key, fromBase64(fixedIv), delivered([ciphertext])),
    )
    expect(await decrypted.text()).toBe('Список покупок')
  },
)
