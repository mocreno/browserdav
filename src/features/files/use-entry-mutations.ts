import {useMutation, useQueryClient} from '@tanstack/react-query'

import {isFault} from '@/features/errors/failure-message'
import {type Connection} from '@/features/session/session'
import {type DavPath} from '@/lib/webdav'

import {createNamedFolder, deleteEntry, moveEntry, type Entry} from './entries'
import {listingKeys} from './listing'
import {uploadLocalFile} from './transfer'

/**
 * A refusal or a broken connection is shown next to the action; anything else
 * is a fault and goes to the page's error screen.
 */
const throwOnError = isFault

/**
 * After any change: folders, names and space are read again. Not awaited: a
 * row that leaves the list unmounts its form, and the callbacks given to
 * `mutate` there (the toast after a move) would never run.
 */
export function useRefetchListings() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({queryKey: listingKeys.all})
}

export function useCreateFolderMutation(
  connection: Connection,
  parent: DavPath,
) {
  const refetch = useRefetchListings()
  return useMutation({
    mutationFn: (name: string) => createNamedFolder(connection, parent, name),
    onSettled: refetch,
    throwOnError,
  })
}

/** A folder at any path: a chosen folder brings its folders along. */
export function useCreateFolderAt(connection: Connection) {
  const refetch = useRefetchListings()
  return useMutation({
    mutationFn: ({parent, name}: {parent: DavPath; name: string}) =>
      createNamedFolder(connection, parent, name),
    onSettled: refetch,
    throwOnError,
  })
}

/** Rename in place or move to another folder: both are one MOVE. */
export function useMoveEntry(
  connection: Connection,
  key: CryptoKey | null,
  from: DavPath,
) {
  const refetch = useRefetchListings()
  return useMutation({
    mutationFn: ({item, to, name}: {item: Entry; to: DavPath; name: string}) =>
      moveEntry({connection, key, from, item, to, name}),
    onSettled: refetch,
    throwOnError,
  })
}

export function useDeleteEntry(connection: Connection, folder: DavPath) {
  const refetch = useRefetchListings()
  return useMutation({
    mutationFn: (item: Entry) => deleteEntry(connection, folder, item),
    onSettled: refetch,
    throwOnError,
  })
}

/** «Отменить загрузку» aborts the request: the person's own act, not a fault. */
const cancelled = (error: Error) =>
  error instanceof DOMException && error.name === 'AbortError'

export function useUploadFile() {
  const refetch = useRefetchListings()
  return useMutation({
    mutationFn: uploadLocalFile,
    onSettled: refetch,
    throwOnError: error => !cancelled(error) && throwOnError(error),
  })
}
