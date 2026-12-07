import {blobGatherer} from '@/lib/streams'

import {
  decryptFilePieces,
  decryptText,
  encryptedFileSize,
  encryptFileChunks,
  encryptText,
  KDF_VERSION,
  toUrlSafeBase64,
} from './crypto'

/**
 * An encrypted file, self-contained: WebDAV keeps only bytes and a name, so
 * the IV, the scheme and the encrypted type live in a header
 * (docs/encryption.md).
 *
 *     0   8  magic: 89 45 4E 43 0D 0A 1A 0A («\x89ENC\r\n\x1A\n»)
 *     8   1  format version (1)
 *     9   1  KDF_VERSION of the key
 *     10  12 file IV of the pieces
 *     22  12 metadata IV
 *     34  4  metadata ciphertext length, big-endian
 *     38  …  metadata ciphertext: JSON {"type": "<MIME>"}
 *     …      pieces of `encryptFileChunks`
 *
 * The magic is built like PNG's: the high byte and the line endings break
 * when a transfer treats the file as text.
 */
const MAGIC = Uint8Array.of(0x89, 0x45, 0x4e, 0x43, 0x0d, 0x0a, 0x1a, 0x0a)
export const FORMAT_VERSION = 1
const FIXED_HEADER_BYTES = 38
const IV_BYTES = 12
const TAG_BYTES = 16
/** A metadata block longer than this is not ours: the type is a short string. */
const MAX_METADATA_BYTES = 4096

/** The bytes do not start as an encrypted file of a version this client reads. */
export class NotEncryptedFileError extends Error {
  name = 'NotEncryptedFileError'
}

type Metadata = {type: string}

/** The whole ciphertext as one Blob, ready for one PUT. */
export async function encryptFileBody(
  key: CryptoKey,
  file: Blob,
): Promise<Blob> {
  const fileIv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const metadata = await encryptText(key, metadataJson(file))
  const header = new Uint8Array(FIXED_HEADER_BYTES + metadata.data.length)
  const view = new DataView(header.buffer)
  header.set(MAGIC)
  header[8] = FORMAT_VERSION
  header[9] = KDF_VERSION
  header.set(fileIv, 10)
  header.set(metadata.iv, 22)
  view.setUint32(34, metadata.data.length)
  header.set(metadata.data, FIXED_HEADER_BYTES)

  // Pieces go into Blobs a group at a time and their arrays are let go: a
  // browser may keep a large Blob on disk, never all the arrays at once.
  const gathered = blobGatherer()
  gathered.add(header)
  for await (const piece of encryptFileChunks(key, fileIv, file))
    gathered.add(piece)
  return gathered.blob()
}

const metadataJson = (file: Blob) =>
  JSON.stringify({type: file.type} satisfies Metadata)

/** Exact size on the server of `file` once encrypted: header plus pieces. */
export function encryptedSizeOf(file: Blob): number {
  const metadataBytes = new TextEncoder().encode(metadataJson(file)).length
  return (
    FIXED_HEADER_BYTES +
    metadataBytes +
    TAG_BYTES +
    encryptedFileSize(file.size)
  )
}

/**
 * Reads the header of an encrypted file as it downloads; the content decrypts as
 * `pieces` is read. Rejects with `NotEncryptedFileError` when the bytes are not an
 * encrypted file, with an `OperationError` (here or from `pieces`) when a piece
 * was changed, moved, cut off or encrypted with another key.
 */
export async function openEncryptedFile(
  key: CryptoKey,
  ciphertext: ReadableStream<Uint8Array>,
): Promise<{type: string; pieces: AsyncGenerator<Uint8Array<ArrayBuffer>>}> {
  const reader = ciphertext.getReader()
  let buffered = new Uint8Array(0)
  const readAtLeast = async (bytes: number) => {
    while (buffered.length < bytes) {
      const {done, value} = await reader.read()
      if (done)
        throw new NotEncryptedFileError('The file ended inside the header')
      const joined = new Uint8Array(buffered.length + value.length)
      joined.set(buffered)
      joined.set(value, buffered.length)
      buffered = joined
    }
  }

  let metadata: Metadata
  let fileIv: Uint8Array
  let headerBytes: number
  try {
    await readAtLeast(FIXED_HEADER_BYTES)
    const view = new DataView(buffered.buffer)
    if (
      !MAGIC.every((byte, index) => buffered[index] === byte) ||
      buffered[8] !== FORMAT_VERSION ||
      buffered[9] !== KDF_VERSION
    )
      throw new NotEncryptedFileError(
        'Not an encrypted file of a known version',
      )
    const metadataBytes = view.getUint32(34)
    if (metadataBytes > MAX_METADATA_BYTES)
      throw new NotEncryptedFileError('Metadata too long')
    headerBytes = FIXED_HEADER_BYTES + metadataBytes
    await readAtLeast(headerBytes)
    fileIv = buffered.slice(10, 22)
    metadata = JSON.parse(
      await decryptText(
        key,
        toUrlSafeBase64(buffered.subarray(22, 34)),
        toUrlSafeBase64(buffered.subarray(FIXED_HEADER_BYTES, headerBytes)),
      ),
    ) as Metadata
  } catch (error) {
    await reader.cancel()
    throw error
  }

  const rest = buffered.slice(headerBytes)
  const pieces = new ReadableStream<Uint8Array>({
    start(controller) {
      if (rest.length > 0) controller.enqueue(rest)
    },
    async pull(controller) {
      const {done, value} = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => reader.cancel(reason),
  })
  return {
    type: metadata.type,
    pieces: decryptFilePieces(key, fileIv, pieces),
  }
}
