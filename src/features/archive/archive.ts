import {loadFolderListing, type FileEntry} from '@/features/files/listing'
import {readStoredFile} from '@/features/files/transfer'
import {type Connection} from '@/features/session/session'
import {
  chooseFileToWrite,
  saveFileToDisk,
  writesChosenFile,
} from '@/lib/save-to-disk'
import {blobGatherer} from '@/lib/streams'
import {type DavPath} from '@/lib/webdav'
import {zipArchive, type ZipEntry} from '@/lib/zip'

/** What goes into the archive of a folder, read from the server before any file. */
export type ArchivePlan = {
  /** `<folder>.zip` */
  fileName: string
  /** The folder and every folder inside, parents first; empty ones too. */
  folders: {entryPath: string[]; modifiedAt: string | null}[]
  /** The key the files were listed with: the one that decrypts them, if any. */
  key: CryptoKey | null
  /** Files as the list shows them; `entryPath` is where each lies in the archive. */
  files: {folder: DavPath; file: FileEntry; entryPath: string[]}[]
  /** All files on the server; `null` when it did not give the size of some. */
  totalBytes: number | null
}

/**
 * Lists the folder and every folder inside, one `Depth: 1` PROPFIND each
 * (servers may refuse `Depth: infinity`), as the list does: the names the key
 * opens are decrypted, every other file keeps its name on the server. The
 * archive keeps the folder itself at its top.
 *
 *     each folder ─┬ its folders → entries, then listed in turn
 *                  └ its files → entries under the names the list shows;
 *                    a name taken in that folder (two files of one name,
 *                    names differing only in case) → «имя (2).txt»;
 *                    «/», «\», «.» or «..» in a name → «_» (`entrySegment`)
 *     a PROPFIND refused (404, 403, …) → DavStatusError, nothing planned
 */
export async function planFolderArchive({
  connection,
  key,
  folder,
  name,
  modifiedAt,
  onFolderListed,
  signal,
}: {
  connection: Connection
  key: CryptoKey | null
  folder: DavPath
  /** The folder's name: the archive's and its top folder's. */
  name: string
  modifiedAt: string | null
  onFolderListed?: (count: number) => void
  signal?: AbortSignal
}): Promise<ArchivePlan> {
  const top = entrySegment(name)
  const plan: ArchivePlan = {
    fileName: `${top}.zip`,
    folders: [],
    key,
    files: [],
    totalBytes: 0,
  }
  const visit = async (
    path: DavPath,
    entryPath: string[],
    folderModifiedAt: string | null,
  ) => {
    signal?.throwIfAborted()
    const view = await loadFolderListing(connection, key, path)
    onFolderListed?.(plan.folders.length + 1)
    plan.folders.push({entryPath, modifiedAt: folderModifiedAt})
    const take = nameTaker()
    const inside = view.folders.map(each => ({
      each,
      entryName: take(each.name, false),
    }))
    for (const file of view.files) {
      plan.files.push({
        folder: path,
        file,
        entryPath: [...entryPath, take(file.name, true)],
      })
      plan.totalBytes =
        plan.totalBytes === null || file.sizeBytes === null
          ? null
          : plan.totalBytes + file.sizeBytes
    }
    for (const {each, entryName} of inside)
      await visit(
        [...path, each.name],
        [...entryPath, entryName],
        each.modifiedAt,
      )
  }
  await visit(folder, [top], modifiedAt)
  return plan
}

/**
 * A name as one level of the archive. A separator, «.» or «..» would put the
 * entry outside the folder it is unpacked into: each becomes «_».
 */
const entrySegment = (name: string) =>
  name === '' || name === '.' || name === '..'
    ? '_'
    : name.replace(/[/\\]/g, '_')

/**
 * Names given in one folder of the archive. Compared as the file systems
 * most people unpack to compare them, without case: a second «Отчёт.pdf»
 * would overwrite the first there.
 */
function nameTaker() {
  const taken = new Set<string>()
  const keyOf = (name: string) => name.normalize().toLocaleLowerCase()
  return (storedAs: string, isFile: boolean) => {
    const name = entrySegment(storedAs)
    const dot = isFile ? name.lastIndexOf('.') : -1
    let candidate = name
    for (let number = 2; taken.has(keyOf(candidate)); number++)
      candidate =
        dot > 0
          ? `${name.slice(0, dot)} (${number})${name.slice(dot)}`
          : `${name} (${number})`
    taken.add(keyOf(candidate))
    return candidate
  }
}

export type ArchiveProgress = {
  /** The file being downloaded: 1-based, 0 before the first. */
  position: number
  fileName: string
  /** Of all files, counted as the server sizes in the listing are. */
  receivedBytes: number
}

/**
 * Downloads the planned files one after another, each as a single download
 * does, and writes them into a ZIP archive as they arrive: no file is held
 * whole, and the archive only as much as `destination` holds.
 *
 *     folders first (empty ones stay), then each file ─┬ downloaded (decrypted, when the plan's key opened it) → its entry
 *                                                      └ fails (404, network, does not decrypt) → stop
 *     all written → `destination` closed
 *     stopped (a failure, `signal`) → `destination` aborted: nothing that looks like an archive is left
 */
export async function writeFolderArchive({
  connection,
  plan,
  destination,
  onProgress,
  signal,
}: {
  connection: Connection
  plan: ArchivePlan
  destination: WritableStream<Uint8Array<ArrayBuffer>>
  onProgress?: (progress: ArchiveProgress) => void
  signal?: AbortSignal
}): Promise<void> {
  const now = new Date()
  const dateOf = (moment: string | null) => (moment ? new Date(moment) : now)
  let receivedBefore = 0
  const entries: ZipEntry[] = [
    ...plan.folders.map((folder): ZipEntry => ({
      kind: 'folder',
      path: folder.entryPath,
      modifiedAt: dateOf(folder.modifiedAt),
    })),
    ...plan.files.map(({folder, file, entryPath}, index): ZipEntry => ({
      kind: 'file',
      path: entryPath,
      modifiedAt: dateOf(file.modifiedAt),
      // The server size of a decrypted file is the ciphertext's: the content is smaller.
      maxBytes: file.sizeBytes,
      content: async function* () {
        const report = (received: number) =>
          onProgress?.({
            position: index + 1,
            fileName: file.name,
            receivedBytes: receivedBefore + received,
          })
        report(0)
        let received = 0
        const {content} = await readStoredFile({
          connection,
          key: plan.key,
          folder,
          file,
          signal,
          onReceived: bytes => {
            received = bytes
            report(bytes)
          },
        })
        yield* content
        receivedBefore += received
      },
    })),
  ]

  const writer = destination.getWriter()
  try {
    for await (const chunk of zipArchive(entries)) {
      signal?.throwIfAborted()
      await writer.write(chunk)
    }
    await writer.close()
  } catch (error) {
    await writer.abort(error)
    throw error
  }
}

export type ArchiveDestination = {
  writable: WritableStream<Uint8Array<ArrayBuffer>>
  /** After a complete archive: hands a gathered one to the browser's downloads. */
  complete: () => void
  /** The bytes went into a file the person chose: nothing on the page shows it. */
  intoChosenFile: boolean
}

/**
 * Where the archive goes. Call it from the person's click: the browser shows
 * its dialog only then.
 *
 *     the browser can write a chosen file ─┬ chosen → that file, written as the archive goes
 *                                          └ dialog closed → null
 *     it cannot → memory, in Blobs of 16 MiB; saved as a download once complete
 */
export async function chooseArchiveDestination(
  fileName: string,
): Promise<ArchiveDestination | null> {
  if (!writesChosenFile()) {
    const gathered = blobGatherer()
    return {
      writable: new WritableStream({write: chunk => gathered.add(chunk)}),
      complete: () =>
        saveFileToDisk(
          new File([gathered.blob()], fileName, {type: 'application/zip'}),
        ),
      intoChosenFile: false,
    }
  }
  const writable = await chooseFileToWrite({
    suggestedName: fileName,
    types: [{description: 'Архив ZIP', accept: {'application/zip': ['.zip']}}],
  })
  return writable && {writable, complete: () => {}, intoChosenFile: true}
}
