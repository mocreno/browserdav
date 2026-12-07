import {decryptBytes, encryptBytes, fromBase64, toUrlSafeBase64} from './crypto'

/**
 * An encrypted file name on the server: URL-safe base64 of IV and ciphertext
 * plus this ending. A file is taken for an encrypted one by its name alone
 * (`readStoredName`); other programs show by the ending what such a file is.
 */
export const ENCRYPTED_NAME_SUFFIX = '.encrypted'

/**
 * The longest name on the server, in bytes. File systems take 255; some
 * servers keep names in database columns of 250 characters.
 */
export const MAX_NAME_BYTES = 250

/**
 * A name is padded with zero bytes to a multiple of this before it is
 * encrypted: the server sees which bucket its length falls into, not the
 * length. No name holds a zero byte (`nameProblem`), so the padding comes
 * off unambiguously.
 */
const NAME_BUCKET_BYTES = 16

const IV_BYTES = 12
const TAG_BYTES = 16

const utf8 = (text: string) => new TextEncoder().encode(text)

/** Unpadded base64 of `bytes` bytes is this long. */
const base64Length = (bytes: number) => Math.ceil((bytes * 4) / 3)

const storedNameLength = (paddedBytes: number) =>
  base64Length(IV_BYTES + paddedBytes + TAG_BYTES) +
  ENCRYPTED_NAME_SUFFIX.length

/**
 * The longest name (in UTF-8 bytes) that still fits `MAX_NAME_BYTES` once
 * padded and encrypted: 144 bytes — 144 Latin or 72 Cyrillic letters.
 */
export const MAX_ENCRYPTED_NAME_BYTES = (() => {
  let bytes = 0
  while (storedNameLength(bytes + NAME_BUCKET_BYTES) <= MAX_NAME_BYTES)
    bytes += NAME_BUCKET_BYTES
  return bytes
})()

/**
 * A name as it is encrypted and compared: in NFC, so a name typed or stored
 * as decomposed letters (macOS gives some names so) is the same name.
 */
export const normalName = (name: string) => name.normalize('NFC')

export async function encryptName(
  key: CryptoKey,
  name: string,
): Promise<string> {
  const bytes = utf8(normalName(name))
  const padded = new Uint8Array(
    Math.ceil(bytes.length / NAME_BUCKET_BYTES) * NAME_BUCKET_BYTES,
  )
  padded.set(bytes)
  const {iv, data} = await encryptBytes(key, padded)
  const joined = new Uint8Array(iv.length + data.length)
  joined.set(iv)
  joined.set(data, iv.length)
  return toUrlSafeBase64(joined) + ENCRYPTED_NAME_SUFFIX
}

export type StoredName =
  /** Not a name this client makes: the file is shown and sent as it is. */
  | {kind: 'plain'; name: string}
  /** A name this client made; there is no key, or the key is another one. */
  | {kind: 'encrypted'}
  | {kind: 'decrypted'; name: string}

/**
 * The IV and ciphertext of a name this client could have made, or `null`:
 * the ending, URL-safe base64 before it, and the length of an IV, one or
 * more whole buckets and a tag. Anything else with the ending belongs to
 * some other program.
 */
function encryptedNameBytes(
  storedName: string,
): Uint8Array<ArrayBuffer> | null {
  if (!storedName.endsWith(ENCRYPTED_NAME_SUFFIX)) return null
  const encoded = storedName.slice(0, -ENCRYPTED_NAME_SUFFIX.length)
  // Base64 is never 4n + 1 characters long.
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return null
  const bytes = fromBase64(encoded)
  const paddedBytes = bytes.length - IV_BYTES - TAG_BYTES
  return paddedBytes > 0 && paddedBytes % NAME_BUCKET_BYTES === 0 ? bytes : null
}

/**
 * What a name on the server is: one this client made or not, and — with a
 * key — the name it hides.
 *
 *     not a name of this client → plain
 *     a name of this client ─┬ no key → encrypted
 *                            ├ the key opens it → decrypted, with the name
 *                            └ it does not (another key's name) → encrypted
 */
export async function readStoredName(
  key: CryptoKey | null,
  storedName: string,
): Promise<StoredName> {
  const bytes = encryptedNameBytes(storedName)
  if (!bytes) return {kind: 'plain', name: storedName}
  if (!key) return {kind: 'encrypted'}
  let padded: Uint8Array
  try {
    padded = await decryptBytes(
      key,
      bytes.slice(0, IV_BYTES),
      bytes.slice(IV_BYTES),
    )
  } catch {
    // A tag that does not match: another key's name.
    return {kind: 'encrypted'}
  }
  let length = padded.length
  while (length > 0 && padded[length - 1] === 0) length--
  return {
    kind: 'decrypted',
    name: new TextDecoder().decode(padded.subarray(0, length)),
  }
}

/**
 * Why this name would not do, or `null`: empty, `.` and `..`, `/`, `\` and
 * control characters are refused by servers or by the computers the files
 * end up on; the length by most. A name that will be encrypted has less room.
 */
export function nameProblem(
  name: string,
  {encrypted}: {encrypted: boolean},
): string | null {
  if (name === '') return 'Введите имя'
  if (name === '.' || name === '..') return 'Имя не может быть «.» или «..»'
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what servers refuse
  if (/[/\\\x00-\x1F\x7F]/.test(name))
    return 'Имя не может содержать «/», «\\» и служебные символы'
  if (
    utf8(normalName(name)).length >
    (encrypted ? MAX_ENCRYPTED_NAME_BYTES : MAX_NAME_BYTES)
  )
    return encrypted
      ? `Имя слишком длинное для зашифрованного файла: можно до ${MAX_ENCRYPTED_NAME_BYTES} латинских букв или ${MAX_ENCRYPTED_NAME_BYTES / 2} русских. Сократите его`
      : `Имя слишком длинное: можно до ${MAX_NAME_BYTES} латинских букв или ${MAX_NAME_BYTES / 2} русских. Сократите его`
  return null
}
