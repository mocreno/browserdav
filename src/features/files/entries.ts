import {
  encryptName,
  nameProblem,
  normalName,
  readStoredName,
} from '@/features/encryption/file-names'
import {type Connection} from '@/features/session/session'
import {PersonFacingError} from '@/lib/person-facing-error'
import {
  createFolder,
  deleteItem,
  listFolder,
  moveItem,
  type DavPath,
} from '@/lib/webdav'

import {type FileEntry, type FolderEntry} from './listing'

export type Entry = FolderEntry | FileEntry

/** The name on the server. */
export const storedNameOf = (item: Entry) =>
  item.kind === 'file' ? item.storedName : item.name

/** A name refused before asking the server, with the reason. */
export class NameRejected extends PersonFacingError {
  name = 'NameRejected'
}

export async function createNamedFolder(
  connection: Connection,
  parent: DavPath,
  name: string,
): Promise<void> {
  const problem = nameProblem(name, {encrypted: false})
  if (problem) throw new NameRejected(problem)
  await createFolder(connection, [...parent, name])
}

/**
 * The names of this key's files in `folder`: their server names differ, so
 * only the client sees that two encrypted files are called the same.
 */
async function encryptedNamesIn(
  connection: Connection,
  key: CryptoKey,
  folder: DavPath,
): Promise<Set<string>> {
  const {entries} = await listFolder(connection, folder)
  const names = new Set<string>()
  for (const entry of entries) {
    if (entry.kind !== 'file') continue
    const stored = await readStoredName(key, entry.name)
    if (stored.kind === 'decrypted') names.add(stored.name)
  }
  return names
}

/**
 * Rename and move are one MOVE: `to` is the folder, `name` the new name.
 *
 *     name refused by the server rules → NameRejected
 *     decrypted file ─┬ a file of this key in `to` is already called so → NameRejected
 *                     └ the new name is encrypted afresh → MOVE
 *     folder, plain file, or a file left encrypted (its name is the one on
 *     the server) → MOVE with that name (taken → 412)
 */
export async function moveEntry({
  connection,
  key,
  from,
  item,
  to,
  name,
}: {
  connection: Connection
  key: CryptoKey | null
  from: DavPath
  item: Entry
  to: DavPath
  name: string
}): Promise<void> {
  // Only the key that opened the name can encrypt a new one.
  const nameKey =
    item.kind === 'file' && item.state === 'decrypted' ? key : null
  const problem = nameProblem(name, {encrypted: nameKey !== null})
  if (problem) throw new NameRejected(problem)
  if (
    nameKey &&
    (await encryptedNamesIn(connection, nameKey, to)).has(normalName(name))
  )
    throw new NameRejected(
      'Здесь уже есть файл с таким именем. Выберите другое имя.',
    )
  const storedName = nameKey ? await encryptName(nameKey, name) : name
  await moveItem(
    connection,
    [...from, storedNameOf(item)],
    [...to, storedName],
    item.kind,
  )
}

/** A folder goes with everything inside. */
export async function deleteEntry(
  connection: Connection,
  folder: DavPath,
  item: Entry,
): Promise<void> {
  await deleteItem(connection, [...folder, storedNameOf(item)], item.kind)
}
