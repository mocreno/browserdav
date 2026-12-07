import {
  encryptedSizeOf,
  encryptFileBody,
  NotEncryptedFileError,
  openEncryptedFile,
} from '@/features/encryption/file-format'
import {encryptName, nameProblem} from '@/features/encryption/file-names'
import {type Connection} from '@/features/session/session'
import {keepScreenOn} from '@/lib/keep-screen-on'
import {PersonFacingError} from '@/lib/person-facing-error'
import {chunksOf, gatherBlob} from '@/lib/streams'
import {
  DavNoAnswer,
  DavStatusError,
  DavUnreachable,
  deleteItem,
  downloadFile,
  uploadFile,
  type DavPath,
} from '@/lib/webdav'

import {type FileEntry} from './listing'

/** Refused before sending for a reason the person can act on. */
export class UploadRejected extends PersonFacingError {
  name = 'UploadRejected'
}

/** The file did not decrypt: changed, cut off, or not an encrypted file at all. */
export class FileDamaged extends PersonFacingError {
  name = 'FileDamaged'
  constructor() {
    super(
      'Файл не расшифровался: его изменили или повредили после загрузки на сервер.',
    )
  }
}

export type UploadPhase = 'encrypting' | 'uploading'

/** What the file takes on the server: encrypted, a little more than it holds. */
export const sizeOnServer = (file: Blob, key: CryptoKey | null) =>
  key ? encryptedSizeOf(file) : file.size

type UploadLocalFileOptions = {
  connection: Connection
  /** With a key the file and its name are encrypted; without, sent as they are. */
  key: CryptoKey | null
  folder: DavPath
  file: File
  /** Space left on the server, when its listing reports it. */
  freeBytes: number | null
  /** The file in the folder the person chose to replace with this one. */
  replacing?: FileEntry
  onProgress?: (fraction: number, stage: UploadPhase) => void
  signal?: AbortSignal
}

/**
 * Sends a file with one PUT: encrypted with its name and type when there is
 * a key, as it is otherwise.
 *
 * A file to encrypt is built whole in a Blob before the PUT; a file sent as
 * it is goes straight from disk.
 *
 *     name refused, no room the server reports → rejected, nothing sent
 *     key ─┬ yes → file and name encrypted → PUT under the new encrypted name
 *          └ no → PUT under the file's own name
 *     PUT ─┬ 2xx ─┬ replaces a file of another name on the server (two encryptions
 *          │      │ of one name differ) → DELETE of that one (already gone — fine)
 *          │      └ otherwise → done: the same name was replaced by the PUT itself
 *          └ refused (507, 423, …), broken or cancelled ─┬ under a new name → DELETE of it (`removeLeftover`)
 *                                                        └ over the replaced file → nothing: it may still be whole
 *            the PUT's failure is what the person sees
 */
export async function uploadLocalFile({
  connection,
  key,
  folder,
  file,
  freeBytes,
  replacing,
  onProgress,
  signal,
}: UploadLocalFileOptions): Promise<void> {
  const problem = nameProblem(file.name, {encrypted: key !== null})
  if (problem) throw new UploadRejected(problem)
  if (
    freeBytes !== null &&
    sizeOnServer(file, key) > freeBytes + (replacing?.sizeBytes ?? 0)
  )
    throw new UploadRejected(
      'На сервере не хватает места для этого файла. Удалите ненужные файлы и попробуйте снова.',
    )

  // A phone that locks hides the tab, and the work stops.
  const screenLock = keepScreenOn()
  try {
    let body: Blob = file
    let storedName = file.name
    if (key) {
      onProgress?.(0, 'encrypting')
      body = await encryptFileBody(key, file)
      storedName = await encryptName(key, file.name)
      signal?.throwIfAborted()
    }
    onProgress?.(0, 'uploading')
    const target = [...folder, storedName]
    const overReplaced = replacing?.storedName === storedName
    try {
      await uploadFile(connection, target, body, {
        onProgress: fraction => onProgress?.(fraction, 'uploading'),
        signal,
      })
    } catch (error) {
      if (!overReplaced) await removeLeftover(connection, target)
      throw error
    }
    if (replacing && !overReplaced)
      await deleteUnlessGone(connection, [...folder, replacing.storedName])
  } finally {
    void screenLock.then(lock => lock?.release())
  }
}

/**
 * Waits between tries to remove what a broken PUT left. The server holds the
 * PUT's lock until it sees the connection break, and a DELETE sent at once
 * may get 423 for a moment.
 */
const LEFTOVER_RETRY_MS = [250, 500, 1000, 2000]

/**
 * A server may keep what arrived of a broken or cancelled PUT under the new
 * name, and it would list as a damaged file. The name is this upload's own,
 * so removing it touches nothing else; when that fails too, the server keeps
 * what it kept.
 *
 *     DELETE ─┬ done, or refused otherwise, or no answer → stop
 *             └ 423 (the PUT's lock is still held) → again after a wait, up to 4 times
 */
async function removeLeftover(connection: Connection, path: DavPath) {
  for (const wait of [0, ...LEFTOVER_RETRY_MS]) {
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    try {
      await deleteItem(connection, path, 'file')
      return
    } catch (error) {
      if (error instanceof DavStatusError && error.status === 423) continue
      if (
        error instanceof DavStatusError ||
        error instanceof DavUnreachable ||
        error instanceof DavNoAnswer
      )
        return
      throw error
    }
  }
}

/** The replaced file is gone either way. */
async function deleteUnlessGone(connection: Connection, path: DavPath) {
  try {
    await deleteItem(connection, path, 'file')
  } catch (error) {
    if (!(error instanceof DavStatusError && error.status === 404)) throw error
  }
}

type ReadStoredFileOptions = {
  connection: Connection
  key: CryptoKey | null
  folder: DavPath
  file: FileEntry
  /** Bytes received from the server so far, to compare with its size in the listing. */
  onReceived?: (bytes: number) => void
  signal?: AbortSignal
}

/**
 * A file the key opened comes as the person put it in, decrypted as it
 * downloads, with its type: only one piece of it is in memory at a time. Any
 * other file — plain, or left encrypted — comes as it is on the server,
 * without a type. Rejects, at once or while read, with `FileDamaged` when a
 * file under a name of this key does not decrypt.
 */
export async function readStoredFile({
  connection,
  key,
  folder,
  file,
  onReceived,
  signal,
}: ReadStoredFileOptions): Promise<{
  type: string
  content: AsyncIterable<Uint8Array<ArrayBuffer>>
}> {
  const body = await downloadFile(connection, [...folder, file.storedName], {
    signal,
  })
  const counted = onReceived ? countReceived(body, onReceived) : body
  if (file.state !== 'decrypted' || !key)
    return {type: '', content: chunksOf(counted)}
  try {
    const {type, pieces} = await openEncryptedFile(key, counted)
    return {type, content: damagedOnFailure(pieces)}
  } catch (error) {
    throw damaged(error) ? new FileDamaged() : error
  }
}

/** A name of this key on bytes that are not this key's file. */
const damaged = (error: unknown) =>
  error instanceof NotEncryptedFileError ||
  (error instanceof DOMException && error.name === 'OperationError')

async function* damagedOnFailure(
  pieces: AsyncIterable<Uint8Array<ArrayBuffer>>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  try {
    yield* pieces
  } catch (error) {
    throw damaged(error) ? new FileDamaged() : error
  }
}

function countReceived(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  onReceived: (bytes: number) => void,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let received = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        received += chunk.length
        onReceived(received)
        controller.enqueue(chunk)
      },
    }),
  )
}

type DownloadOptions = Omit<ReadStoredFileOptions, 'onReceived' | 'signal'> & {
  /** Counted against the size from the listing; never called when the server gave none. */
  onProgress?: (fraction: number) => void
}

function readWithProgress({onProgress, ...options}: DownloadOptions) {
  const sizeBytes = options.file.sizeBytes
  return readStoredFile({
    ...options,
    onReceived:
      onProgress && sizeBytes
        ? received => onProgress(Math.min(1, received / sizeBytes))
        : undefined,
  })
}

/**
 * The file of `readStoredFile` gathered whole in memory, under the name the
 * list shows.
 */
export async function downloadStoredFile(
  options: DownloadOptions,
): Promise<File> {
  const {type, content} = await readWithProgress(options)
  return new File([await gatherBlob(content)], options.file.name, {type})
}

/**
 * The file of `readStoredFile` written piece by piece into a file the person
 * chose: only one piece of it is in memory. A file that fails on the way is
 * not written at all.
 */
export async function writeStoredFile({
  destination,
  ...options
}: DownloadOptions & {
  destination: WritableStream<Uint8Array<ArrayBuffer>>
}): Promise<void> {
  const writer = destination.getWriter()
  try {
    const {content} = await readWithProgress(options)
    for await (const chunk of content) await writer.write(chunk)
    await writer.close()
  } catch (error) {
    await writer.abort(error)
    throw error
  }
}
