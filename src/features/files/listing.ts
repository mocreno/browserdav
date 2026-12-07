import {queryOptions} from '@tanstack/react-query'

import {readStoredName} from '@/features/encryption/file-names'
import {type Connection} from '@/features/session/session'
import {concurrencyLimit} from '@/lib/concurrency'
import {listFolder, type DavPath, type DavQuota} from '@/lib/webdav'

/** The open folder of a connection, read with the entered key, if any. */
export type FolderScope = {
  connection: Connection
  /** `null` until the person enters one: nothing is decrypted or encrypted. */
  masterKey: CryptoKey | null
  path: DavPath
}

export type FolderEntry = {
  kind: 'folder'
  /** Folder names are not encrypted (docs/encryption.md, «Папки»). */
  name: string
  modifiedAt: string | null
}

export type FileEntry = {
  kind: 'file'
  /** The name on the server: encrypted ones end with `ENCRYPTED_NAME_SUFFIX`. */
  storedName: string
  /** What people see: the decrypted name, otherwise the name on the server. */
  name: string
  /**
   * `plain` — not encrypted by this client; `encrypted` — encrypted by it and
   * closed (no key, or another key's file); `decrypted` — opened by the key.
   */
  state: 'plain' | 'encrypted' | 'decrypted'
  /** On the server, when it says; an encrypted file is a little larger than the original. */
  sizeBytes: number | null
  modifiedAt: string | null
}

export type FolderListing = {
  folders: FolderEntry[]
  files: FileEntry[]
  quota: DavQuota | null
}

// CryptoKey cannot be part of a query key, so each key gets a number; 0 is no key.
const keyNumbers = new WeakMap<CryptoKey, number>()
let lastKeyNumber = 0

function keyNumber(key: CryptoKey | null): number {
  if (!key) return 0
  let number = keyNumbers.get(key)
  if (number === undefined) {
    number = ++lastKeyNumber
    keyNumbers.set(key, number)
  }
  return number
}

export const listingKeys = {
  all: ['listing'] as const,
  folder: (connection: Connection, key: CryptoKey | null, path: DavPath) =>
    [
      ...listingKeys.all,
      connection.baseUrl,
      connection.login,
      'folder',
      keyNumber(key),
      ...path,
    ] as const,
  folderTree: (connection: Connection) =>
    [...listingKeys.all, connection.baseUrl, connection.login, 'tree'] as const,
}

const byName = <Item extends {name: string}>(items: Item[]) =>
  items.toSorted((a, b) => a.name.localeCompare(b.name, 'ru'))

/** Everything in the folder; the names the key opens are decrypted. */
export async function loadFolderListing(
  connection: Connection,
  key: CryptoKey | null,
  path: DavPath,
): Promise<FolderListing> {
  const {entries, quota} = await listFolder(connection, path)
  const folders: FolderEntry[] = []
  const files: FileEntry[] = []
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      folders.push({
        kind: 'folder',
        name: entry.name,
        modifiedAt: entry.modifiedAt,
      })
      continue
    }
    const stored = await readStoredName(key, entry.name)
    files.push({
      kind: 'file',
      storedName: entry.name,
      name: stored.kind === 'encrypted' ? entry.name : stored.name,
      state: stored.kind,
      sizeBytes: entry.sizeBytes,
      modifiedAt: entry.modifiedAt,
    })
  }
  return {folders: byName(folders), files: byName(files), quota}
}

export const folderListingQuery = (
  connection: Connection,
  key: CryptoKey | null,
  path: DavPath,
) =>
  queryOptions({
    queryKey: listingKeys.folder(connection, key, path),
    queryFn: () => loadFolderListing(connection, key, path),
    // Names stay in memory only while shown.
    gcTime: 0,
  })

export type FolderTreeNode = {name: string; path: DavPath; depth: number}

/** PROPFINDs of the folder tree at once: enough to be quick, few enough for any server. */
export const TREE_LISTINGS_AT_ONCE = 4

/**
 * Every folder of the connection, parents before children: where a file or a
 * folder can be moved. Servers may refuse `Depth: infinity` (RFC 4918 lets
 * them), so each folder is listed in turn, `TREE_LISTINGS_AT_ONCE` at a time.
 */
export const folderTreeQuery = (connection: Connection) =>
  queryOptions({
    queryKey: listingKeys.folderTree(connection),
    queryFn: async (): Promise<FolderTreeNode[]> => {
      const limit = concurrencyLimit(TREE_LISTINGS_AT_ONCE)
      const walk = async (path: DavPath): Promise<FolderTreeNode[]> => {
        const {entries} = await limit(() => listFolder(connection, path))
        const folders = byName(entries.filter(entry => entry.kind === 'folder'))
        const branches = await Promise.all(
          folders.map(async folder => {
            const folderPath = [...path, folder.name]
            return [
              {name: folder.name, path: folderPath, depth: path.length},
              ...(await walk(folderPath)),
            ]
          }),
        )
        return branches.flat()
      }
      return walk([])
    },
    staleTime: 0,
  })
