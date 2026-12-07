// @vitest-environment node
import {expect, test, vi} from 'vitest'

import {BLOB_GROUP_BYTES, gatherBlob} from '@/lib/streams'

import {FILE_CHUNK_BYTES} from './crypto'
import {
  encryptedSizeOf,
  encryptFileBody,
  NotEncryptedFileError,
  openEncryptedFile,
} from './file-format'

const randomKey = () =>
  crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, [
    'encrypt',
    'decrypt',
  ])

/** The bytes as the network delivers them: in slices unrelated to the format. */
function delivered(
  bytes: Uint8Array,
  slice = 7_001,
): ReadableStream<Uint8Array> {
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(sent, sent + slice))
      sent += slice
    },
  })
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

/** The whole file read through: the header, then every piece. */
async function decryptFileBody(
  key: CryptoKey,
  ciphertext: ReadableStream<Uint8Array>,
) {
  const {type, pieces} = await openEncryptedFile(key, ciphertext)
  return {type, content: await gatherBlob(pieces)}
}

test.each([0, 3, FILE_CHUNK_BYTES + 17])(
  'a file of %i bytes and its type survive encryption, upload size and download',
  async size => {
    const key = await randomKey()
    const content = Uint8Array.from({length: size}, (_, i) => (i * 7) % 256)
    const file = new Blob([content], {type: 'image/jpeg'})

    const encrypted = await encryptFileBody(key, file)
    expect(encrypted.size).toBe(encryptedSizeOf(file))

    const {content: decrypted, type} = await decryptFileBody(
      key,
      delivered(await bytesOf(encrypted)),
    )
    expect(type).toBe('image/jpeg')
    expect(await bytesOf(decrypted)).toEqual(content)
  },
)

test('the server sees the magic, but neither the content nor the type', async () => {
  const key = await randomKey()
  const text = 'Пароль от почты: секрет'
  const bytes = await bytesOf(
    await encryptFileBody(key, new Blob([text], {type: 'text/plain'})),
  )
  expect([...bytes.subarray(0, 8)]).toEqual([
    0x89, 0x45, 0x4e, 0x43, 0x0d, 0x0a, 0x1a, 0x0a,
  ])
  const encrypted = new TextDecoder().decode(bytes)
  expect(encrypted).not.toContain('секрет')
  expect(encrypted).not.toContain('text/plain')
})

test('another key does not decrypt the file', async () => {
  const encrypted = await encryptFileBody(await randomKey(), new Blob(['x']))
  await expect(
    decryptFileBody(await randomKey(), delivered(await bytesOf(encrypted))),
  ).rejects.toMatchObject({name: 'OperationError'})
})

test('a changed byte of the content or a cut-off end does not decrypt', async () => {
  const key = await randomKey()
  const bytes = await bytesOf(
    await encryptFileBody(
      key,
      new Blob([new Uint8Array(FILE_CHUNK_BYTES * 2)]),
    ),
  )
  const changed = bytes.slice()
  changed[bytes.length - 100]! ^= 1

  await expect(decryptFileBody(key, delivered(changed))).rejects.toThrow()
  await expect(
    decryptFileBody(key, delivered(bytes.slice(0, bytes.length - 1))),
  ).rejects.toThrow()
})

test('a plain file, a changed magic or an unknown version is not an encrypted file', async () => {
  const key = await randomKey()
  await expect(
    decryptFileBody(key, delivered(new TextEncoder().encode('%PDF-1.7 …'))),
  ).rejects.toBeInstanceOf(NotEncryptedFileError)

  const bytes = await bytesOf(await encryptFileBody(key, new Blob(['x'])))
  const otherMagic = bytes.slice()
  otherMagic[4] = 0x0a
  await expect(
    decryptFileBody(key, delivered(otherMagic)),
  ).rejects.toBeInstanceOf(NotEncryptedFileError)
  bytes[8] = 2
  await expect(decryptFileBody(key, delivered(bytes))).rejects.toBeInstanceOf(
    NotEncryptedFileError,
  )
})

test('encrypting a large file never holds its whole ciphertext in arrays', async () => {
  const key = await randomKey()
  const file = new Blob([new Uint8Array(4 * BLOB_GROUP_BYTES)])
  // Arrays handed to one Blob at once are alive together.
  let mostArrayBytes = 0
  const RealBlob = Blob
  vi.stubGlobal(
    'Blob',
    class extends RealBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        const arrayBytes = (parts ?? []).reduce(
          (sum, part) => sum + (part instanceof Uint8Array ? part.length : 0),
          0,
        )
        mostArrayBytes = Math.max(mostArrayBytes, arrayBytes)
      }
    },
  )
  const encrypted = await encryptFileBody(key, file).finally(() =>
    vi.unstubAllGlobals(),
  )
  expect(encrypted.size).toBe(encryptedSizeOf(file))
  expect(mostArrayBytes).toBeGreaterThan(0)
  expect(mostArrayBytes).toBeLessThanOrEqual(
    BLOB_GROUP_BYTES + FILE_CHUNK_BYTES + 1024,
  )
})
