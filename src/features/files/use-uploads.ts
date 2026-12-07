import {useEffect, useRef, useState} from 'react'

import {useBlocker} from '@tanstack/react-router'
import {atom, useSetAtom} from 'jotai'
import {toast} from 'sonner'

import {normalName} from '@/features/encryption/file-names'
import {failureMessage} from '@/features/errors/failure-message'
import {type DavPath} from '@/lib/webdav'

import {byChosenFolder, type ChosenFile} from './chosen-files'
import {folderNameOf} from './folder-route'
import {type FileEntry, type FolderListing, type FolderScope} from './listing'
import {sizeOnServer, type UploadPhase} from './transfer'
import {useCreateFolderAt, useUploadFile} from './use-entry-mutations'

/** Files are still being sent: disconnecting would abort them, so it asks first. */
export const uploadRunningAtom = atom(false)

export type UploadProgress = {
  percent: number
  fileName: string
  phase: UploadPhase
  /** «файл 2 из 5» */
  position: number
  total: number
}

/** Files chosen at once: where they go, with which key, and what each would replace. */
type Batch = {
  path: DavPath
  /** The key entered when the files were chosen: all of them go with it, or all without. */
  key: CryptoKey | null
  files: ChosenFile[]
  /** The file in the folder each same-named chosen file would replace. */
  sameNamed: Map<ChosenFile, FileEntry>
}

/** A batch still waiting for «заменить?» about its same-named files. */
type Choice = Batch & {
  /** Same-named files not answered yet; the first is being asked about. */
  asking: ChosenFile[]
  /** Same-named files the person chose to keep. */
  kept: ChosenFile[]
}

/**
 * Files and whole folders go into the folder they were chosen in, one file
 * after another: encrypted on this device first when a key is entered, as
 * they are otherwise. Folder names are never encrypted. Lives as long as the
 * file browser: moving between folders does not stop it.
 *
 *     choose ─┬ a folder named like a folder or a file on the server there
 *             │   → toast, none of its files sent: a chosen folder is always a new one
 *             ├ a file named like a file there (`sameNamedIn`) → `asking` for each ─┬ replace → queued
 *             │                                                                    └ keep → skipped
 *             └ the rest → queued: the folders' files, then the files chosen by themselves
 *     each queued file ─┬ lay in a chosen folder → its folders are made first, once for the batch
 *                       ├ saved ─┬ chosen by itself ─┬ the person is in that folder → it shows in the list
 *                       │        │                   └ elsewhere → toast with the file and the folder
 *                       │        └ in a chosen folder → no toast; one for the folder when the queue ends
 *                       │            with all its files saved and the person elsewhere
 *                       ├ cancelled, left the page or disconnected → the rest dropped, no toast
 *                       └ refused (no room, name too long, 423, …) → toast with the reason, the next file goes on
 */
export function useUploads(
  scope: FolderScope,
  listing: FolderListing | undefined,
) {
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [choice, setChoice] = useState<Choice | null>(null)
  const upload = useUploadFile()
  const createFolder = useCreateFolderAt(scope.connection)
  const running = progress !== null
  const setRunning = useSetAtom(uploadRunningAtom)
  useEffect(() => {
    setRunning(running)
    return () => setRunning(false)
  }, [running, setRunning])
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])
  // Where the person is when a file is done.
  const latestPath = useRef(scope.path)
  useEffect(() => {
    latestPath.current = scope.path
  })
  // Leaving the page aborts the files still being sent; moving between folders does not.
  useBlocker({
    shouldBlockFn: ({current, next}) =>
      current.pathname !== next.pathname &&
      !window.confirm(
        'Файлы ещё загружаются. Если уйти со страницы, загрузка прервётся. Уйти?',
      ),
    disabled: !running,
    enableBeforeUnload: running,
  })

  const sendAll = async ({path, key, files, sameNamed}: Batch) => {
    const controller = new AbortController()
    job.current = controller
    let free = listing?.quota?.freeBytes ?? null
    // Chosen folders made so far, by their path on the server.
    const madeFolders = new Set<string>()
    const folderOf = async (folders: string[]) => {
      for (const [depth, name] of folders.entries()) {
        const parent = [...path, ...folders.slice(0, depth)]
        const made = [...parent, name].join('/')
        if (madeFolders.has(made)) continue
        await createFolder.mutateAsync({parent, name})
        madeFolders.add(made)
      }
      return [...path, ...folders]
    }
    const chosenFolders = new Set<string>()
    const incompleteFolders = new Set<string>()
    let stopped = false
    for (const [index, chosen] of files.entries()) {
      const {file, folders} = chosen
      const position = index + 1
      const [chosenFolder] = folders
      if (chosenFolder !== undefined) chosenFolders.add(chosenFolder)
      const report = (fraction: number, phase: UploadPhase) =>
        setProgress({
          percent: Math.round(fraction * 100),
          fileName: file.name,
          phase,
          position,
          total: files.length,
        })
      report(0, key ? 'encrypting' : 'uploading')
      const replaced = sameNamed.get(chosen)
      try {
        await upload.mutateAsync({
          connection: scope.connection,
          key,
          folder: await folderOf(folders),
          file,
          freeBytes: free,
          replacing: replaced,
          onProgress: report,
          signal: controller.signal,
        })
        if (free !== null)
          free -= sizeOnServer(file, key) - (replaced?.sizeBytes ?? 0)
        // In the open folder the file shows in the list; elsewhere nothing would show it.
        if (
          chosenFolder === undefined &&
          latestPath.current.join('/') !== path.join('/')
        )
          toast.success(
            `Файл «${file.name}» загружен в папку «${folderNameOf(path)}»`,
          )
      } catch (error) {
        const message = failureMessage(error)
        // A fault goes to the page's error screen (`throwOnError`).
        stopped = controller.signal.aborted || message === null
        if (stopped) break
        if (chosenFolder !== undefined) incompleteFolders.add(chosenFolder)
        toast.error(`Не удалось загрузить «${file.name}»`, {
          description: message,
        })
      }
    }
    setProgress(null)
    if (stopped || latestPath.current.join('/') === path.join('/')) return
    for (const name of chosenFolders)
      if (!incompleteFolders.has(name))
        toast.success(
          `Папка «${name}» загружена в папку «${folderNameOf(path)}»`,
        )
  }

  const choose = (chosen: ChosenFile[]) => {
    if (chosen.length === 0 || running) return
    const {folders, loose} = byChosenFolder(chosen)
    const takenNames = new Set([
      ...(listing?.folders ?? []).map(folder => folder.name),
      ...(listing?.files ?? []).map(file => file.storedName),
    ])
    const files: ChosenFile[] = []
    for (const [name, inFolder] of folders)
      if (takenNames.has(name))
        toast.error(`Папка «${name}» не загружена`, {
          description:
            'Здесь уже есть папка или файл с таким именем. Переименуйте свою папку и загрузите снова — или откройте папку здесь и добавьте файлы прямо в неё.',
        })
      else files.push(...inFolder)
    files.push(...loose)
    if (files.length === 0) return
    const batch = {
      path: scope.path,
      key: scope.masterKey,
      files,
      sameNamed: sameNamedIn(listing?.files ?? [], loose, scope.masterKey),
    }
    if (batch.sameNamed.size === 0) void sendAll(batch)
    else setChoice({...batch, asking: [...batch.sameNamed.keys()], kept: []})
  }

  const answer = (replace: boolean) => {
    if (!choice) return
    const [file, ...asking] = choice.asking
    const kept = replace || !file ? choice.kept : [...choice.kept, file]
    if (asking.length > 0) {
      setChoice({...choice, asking, kept})
      return
    }
    setChoice(null)
    const files = choice.files.filter(each => !kept.includes(each))
    if (files.length > 0) void sendAll({...choice, files})
  }

  return {
    progress,
    /** The same-named file waiting for «Заменить» or «Не заменять». */
    asking: choice?.asking[0],
    choose,
    answer,
    /** Stops the file being sent and drops the rest; saved files stay. */
    cancel: () => job.current?.abort(),
  }
}

export type Uploads = ReturnType<typeof useUploads>

/**
 * The file in the folder each chosen file would take the place of.
 *
 *     with a key → the file this key opened under that name: on the server the
 *                  two names differ, so only here is it seen
 *     without → the file under that very name on the server: the PUT replaces it
 */
function sameNamedIn(
  inFolder: FileEntry[],
  chosen: ChosenFile[],
  key: CryptoKey | null,
): Map<ChosenFile, FileEntry> {
  const sameNamed = new Map<ChosenFile, FileEntry>()
  for (const each of chosen) {
    const {name} = each.file
    const found = key
      ? inFolder.find(
          entry =>
            entry.state === 'decrypted' && entry.name === normalName(name),
        )
      : inFolder.find(entry => entry.storedName === name)
    if (found) sameNamed.set(each, found)
  }
  return sameNamed
}
