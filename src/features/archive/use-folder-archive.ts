import {useEffect, useRef, useState} from 'react'

import {useBlocker} from '@tanstack/react-router'
import {atom, useSetAtom} from 'jotai'
import {toast} from 'sonner'

import {failureMessage} from '@/features/errors/failure-message'
import {type FolderScope} from '@/features/files/listing'
import {useRefetchListings} from '@/features/files/use-entry-mutations'
import {disconnectIfSignedOut} from '@/features/session/session'
import {keepScreenOn} from '@/lib/keep-screen-on'
import {writesChosenFile} from '@/lib/save-to-disk'
import {FITS_PHONE_MEMORY_BYTES} from '@/lib/streams'
import {type DavPath} from '@/lib/webdav'

import {
  chooseArchiveDestination,
  planFolderArchive,
  writeFolderArchive,
  type ArchivePlan,
  type ArchiveProgress,
} from './archive'

/** How many archives are being written: disconnecting would stop them, so it asks first. */
export const archivesWritingAtom = atom(0)

export type FolderArchiveState =
  | {step: 'listing'; foldersListed: number}
  | {
      step: 'ready'
      plan: ArchivePlan
      /** The browser asks where to save and the archive goes there as it is written. */
      streamsToDisk: boolean
      /** The archive gathers in memory first and is large or of unknown size. */
      mayNotFitMemory: boolean
    }
  | {
      step: 'writing'
      plan: ArchivePlan
      progress: ArchiveProgress
      /** Of the bytes on the server; `null` when it did not give every size. */
      percent: number | null
    }
  /** `message` names the file and the reason, in the app's words for failures. */
  | {step: 'failed'; message: string}

export type FolderArchive = {
  /** The archive's panel is shown; `state` stays as it was while it closes. */
  isOpen: boolean
  state: FolderArchiveState
  /** Bytes are going into the archive: leaving the page asks first. */
  isWriting: boolean
  /** Opens the panel and lists what goes in. */
  start: () => void
  /** From the person's click only: the browser may show its «save as» dialog. */
  save: () => void
  /** Stops whatever runs and closes the panel; nothing is saved. */
  close: () => void
}

const folderOf = (search: object) =>
  'folder' in search ? search.folder : undefined

/**
 * The archive of one folder: what goes in, then the bytes to where the person
 * saves it. One job at a time per folder; leaving the folder stops it.
 *
 *     start → listing ─┬ listed → ready ─┬ save → «save as» ─┬ chosen (or no dialog) → writing
 *                      │                 │                   └ dialog closed → ready
 *                      │                 └ close → closed
 *                      └ refused (404, 403, network) → failed: the reason
 *     writing ─┬ done → closed; a chosen file → toast (nothing on the page shows it),
 *              │                otherwise the browser's download
 *              ├ a file fails (404, network, does not decrypt) → failed: which file and why, list read again
 *              └ close, another folder, disconnecting → stopped, nothing saved, no word
 *     anything else (the app's or the browser's fault) → the page's error screen
 */
export function useFolderArchive({
  context,
  folder,
  name,
  modifiedAt,
}: {
  context: FolderScope
  folder: DavPath
  /** The folder's name, or «Мои файлы» for the connection's folder: also the archive's. */
  name: string
  modifiedAt: string | null
}): FolderArchive {
  const [isOpen, setIsOpen] = useState(false)
  const [state, setState] = useState<FolderArchiveState>({
    step: 'listing',
    foldersListed: 0,
  })
  const [fault, setFault] = useState<{error: unknown} | null>(null)
  const job = useRef<AbortController | null>(null)
  const refetch = useRefetchListings()

  // A panel belongs to the folder it was opened in.
  const folderKey = folder.join('/')
  const [openedIn, setOpenedIn] = useState(folderKey)
  if (openedIn !== folderKey) {
    setOpenedIn(folderKey)
    setIsOpen(false)
  }
  useEffect(() => () => job.current?.abort(), [folderKey])

  const isWriting = isOpen && state.step === 'writing'
  const setWriting = useSetAtom(archivesWritingAtom)
  useEffect(() => {
    if (!isWriting) return
    setWriting(count => count + 1)
    return () => setWriting(count => count - 1)
  }, [isWriting, setWriting])
  useBlocker({
    shouldBlockFn: ({current, next}) =>
      (current.pathname !== next.pathname ||
        folderOf(current.search) !== folderOf(next.search)) &&
      !window.confirm(
        'Архив ещё сохраняется. Если уйти, он не сохранится. Уйти?',
      ),
    disabled: !isWriting,
    enableBeforeUnload: isWriting,
  })

  const begin = () => {
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    return controller
  }
  const current = (controller: AbortController) =>
    job.current === controller && !controller.signal.aborted

  const fail = (
    controller: AbortController,
    error: unknown,
    fileName: string | null,
  ) => {
    // Stopped by the person or by leaving: nothing to say.
    if (!current(controller)) return
    const message = failureMessage(error)
    if (message === null) return setFault({error})
    disconnectIfSignedOut(error)
    // A file or a folder may be gone: the list shows what is there now.
    refetch()
    setState({
      step: 'failed',
      message:
        fileName === null
          ? `Не удалось составить список файлов. ${message}`
          : `Не удалось скачать «${fileName}». ${message}`,
    })
  }

  const start = () => {
    const controller = begin()
    setState({step: 'listing', foldersListed: 0})
    setIsOpen(true)
    planFolderArchive({
      connection: context.connection,
      key: context.masterKey,
      folder,
      name,
      modifiedAt,
      signal: controller.signal,
      onFolderListed: foldersListed => {
        if (current(controller)) setState({step: 'listing', foldersListed})
      },
    }).then(
      plan => {
        if (!current(controller)) return
        const streamsToDisk = writesChosenFile()
        setState({
          step: 'ready',
          plan,
          streamsToDisk,
          mayNotFitMemory:
            !streamsToDisk &&
            (plan.totalBytes === null ||
              plan.totalBytes > FITS_PHONE_MEMORY_BYTES),
        })
      },
      (error: unknown) => fail(controller, error, null),
    )
  }

  const write = async (plan: ArchivePlan) => {
    // A second «Сохранить архив» replaces the first instead of saving twice.
    const controller = begin()
    let fileName: string | null = null
    try {
      const destination = await chooseArchiveDestination(plan.fileName)
      if (!destination || !current(controller)) return
      const percentOf = (progress: ArchiveProgress) =>
        plan.totalBytes
          ? Math.min(
              100,
              Math.round((progress.receivedBytes / plan.totalBytes) * 100),
            )
          : null
      let shown: Extract<FolderArchiveState, {step: 'writing'}> | null = null
      const show = (progress: ArchiveProgress) => {
        const percent = percentOf(progress)
        // A render per file and per percent, not per network chunk.
        if (
          shown?.progress.position === progress.position &&
          shown.percent === percent
        )
          return
        shown = {step: 'writing', plan, progress, percent}
        setState(shown)
      }
      show({position: 0, fileName: '', receivedBytes: 0})
      // A phone that locks hides the tab, and the download stops.
      const screenLock = keepScreenOn()
      try {
        await writeFolderArchive({
          connection: context.connection,
          plan,
          destination: destination.writable,
          signal: controller.signal,
          onProgress: progress => {
            fileName = progress.fileName
            if (current(controller)) show(progress)
          },
        })
      } finally {
        void screenLock.then(lock => lock?.release())
      }
      destination.complete()
      if (destination.intoChosenFile)
        toast.success(`Архив «${plan.fileName}» сохранён`)
      if (current(controller)) close()
    } catch (error) {
      fail(controller, error, fileName)
    }
  }

  const close = () => {
    job.current?.abort()
    job.current = null
    setIsOpen(false)
  }

  if (fault) throw fault.error
  return {
    isOpen,
    state,
    isWriting,
    start,
    save: () => {
      if (state.step === 'ready') void write(state.plan)
    },
    close,
  }
}
