// Seed phrase -> Argon2id -> AES-256-GCM master key. The key lives only in
// memory: it is never sent to the server and never put into browser storage.

/**
 * The key scheme every file records in its header (`file-format.ts`): Argon2id
 * of the secret in NFC with the parameters below, salt `KEY_SALT`,
 * AES-256-GCM with a 12-byte IV;
 * the content in pieces of `FILE_CHUNK_BYTES` (`encryptFileChunks`). Changing
 * any of it means a new version for new files; files under an older version
 * keep their scheme forever.
 */
export const KDF_VERSION = 1

/**
 * One salt for every folder: WebDAV gives nothing stable to salt with that
 * every reader of the files shares (docs/encryption.md, «Соль»). Random
 * bytes, so the key belongs to this format and to no other program.
 */
const KEY_SALT = Uint8Array.from(
  '0176120ce37ed553d8ba0c521f87f0f4'.match(/../g)!,
  pair => parseInt(pair, 16),
)

// Memory-hard parameters, resistant to GPU attacks. Changing any of them makes
// every file of this KDF_VERSION undecryptable.
const ARGON2_MEMORY_KIB = 131072
const ARGON2_ITERATIONS = 3
const ARGON2_PARALLELISM = 1
const ARGON2_HASH_BYTES = 32

const IV_BYTES = 12
const TAG_BYTES = 16

export type Encrypted = {
  iv: Uint8Array<ArrayBuffer>
  data: Uint8Array<ArrayBuffer>
}

/** Argon2 WASM (~1 MB) is fetched only when someone actually enters a key. */
async function loadArgon2() {
  return import('argon2-browser/dist/argon2-bundled.min.js')
}

/**
 * Derives the master key: the same phrase or password gives the same key on
 * any device. NFC first: a keyboard may type «й» as one character or as two.
 */
export async function deriveMasterKey(secret: string): Promise<CryptoKey> {
  const argon2 = await loadArgon2()
  const {hash} = await argon2.hash({
    pass: secret.normalize('NFC'),
    salt: KEY_SALT,
    time: ARGON2_ITERATIONS,
    mem: ARGON2_MEMORY_KIB,
    parallelism: ARGON2_PARALLELISM,
    hashLen: ARGON2_HASH_BYTES,
    type: argon2.ArgonType.Argon2id,
  })
  return crypto.subtle.importKey(
    'raw',
    hash,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptBytes(
  key: CryptoKey,
  data: BufferSource,
): Promise<Encrypted> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const encrypted = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv},
    key,
    data,
  )
  return {iv, data: new Uint8Array(encrypted)}
}

/** Rejects when the data was encrypted with another key. */
export async function decryptBytes(
  key: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await crypto.subtle.decrypt({name: 'AES-GCM', iv}, key, data),
  )
}

export async function encryptText(
  key: CryptoKey,
  text: string,
): Promise<Encrypted> {
  return encryptBytes(key, new TextEncoder().encode(text))
}

/** Accepts both standard and URL-safe base64. */
export async function decryptText(
  key: CryptoKey,
  ivBase64: string,
  dataBase64: string,
): Promise<string> {
  const bytes = await decryptBytes(
    key,
    fromBase64(ivBase64),
    fromBase64(dataBase64),
  )
  return new TextDecoder().decode(bytes)
}

/**
 * A file is encrypted in pieces of this many bytes, each with its own tag,
 * so neither side holds the whole file: the upload reads, encrypts and sends a
 * piece at a time, the download decrypts the response as it arrives.
 */
export const FILE_CHUNK_BYTES = 1024 * 1024
const FILE_CHUNK_CIPHER_BYTES = FILE_CHUNK_BYTES + TAG_BYTES

/** Ciphertext size of a file: a tag per piece; an empty file is one empty piece. */
export function encryptedFileSize(plainBytes: number): number {
  return (
    plainBytes +
    TAG_BYTES * Math.max(1, Math.ceil(plainBytes / FILE_CHUNK_BYTES))
  )
}

// Piece i: the file IV with i XOR-ed into its last 4 bytes, so a piece moved to
// another place fails its tag. The last piece says so in its additional data,
// so a file cut at a piece boundary fails too.
function chunkIv(fileIv: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const iv = Uint8Array.from(fileIv)
  const view = new DataView(iv.buffer)
  view.setUint32(IV_BYTES - 4, view.getUint32(IV_BYTES - 4) ^ index)
  return iv
}

const chunkAad = (last: boolean) => Uint8Array.of(last ? 1 : 0)

/** Reads and encrypts the file a piece at a time. */
export async function* encryptFileChunks(
  key: CryptoKey,
  fileIv: Uint8Array,
  file: Blob,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const count = Math.max(1, Math.ceil(file.size / FILE_CHUNK_BYTES))
  for (let index = 0; index < count; index++) {
    const start = index * FILE_CHUNK_BYTES
    const plain = await file
      .slice(start, start + FILE_CHUNK_BYTES)
      .arrayBuffer()
    yield new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: chunkIv(fileIv, index),
          additionalData: chunkAad(index === count - 1),
        },
        key,
        plain,
      ),
    )
  }
}

/**
 * Decrypts the ciphertext as it arrives, a piece at a time: a piece is
 * decrypted once the next byte shows it is not the last; the one the stream
 * ends on is the last. Rejects when any piece was changed, moved or cut off.
 */
export async function* decryptFilePieces(
  key: CryptoKey,
  fileIv: Uint8Array,
  ciphertext: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const piece = new Uint8Array(FILE_CHUNK_CIPHER_BYTES)
  let filled = 0
  let index = 0

  const decryptPiece = async (last: boolean) => {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: chunkIv(fileIv, index),
          additionalData: chunkAad(last),
        },
        key,
        piece.subarray(0, filled),
      ),
    )
    index++
    filled = 0
    return plain
  }

  const reader = ciphertext.getReader()
  let finished = false
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      let offset = 0
      while (offset < value.length) {
        if (filled === FILE_CHUNK_CIPHER_BYTES) yield await decryptPiece(false)
        const take = Math.min(
          value.length - offset,
          FILE_CHUNK_CIPHER_BYTES - filled,
        )
        piece.set(value.subarray(offset, offset + take), filled)
        filled += take
        offset += take
      }
    }
    finished = true
    yield await decryptPiece(true)
  } finally {
    // A piece that does not decrypt, or the reader stopped: the rest of the
    // download is not needed.
    if (!finished) await reader.cancel()
  }
}

export function toUrlSafeBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const standard = base64.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(standard.padEnd(Math.ceil(standard.length / 4) * 4, '='))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}
