import {useState} from 'react'

import {DownloadIcon} from 'lucide-react'
import {toast} from 'sonner'

import {Button} from '@/components/ui/button'
import {Spinner} from '@/components/ui/spinner'
import {failureMessage} from '@/features/errors/failure-message'
import {askBeforeClosingTab} from '@/lib/closing-tab'
import {
  chooseFileToWrite,
  saveFileToDisk,
  writesChosenFile,
} from '@/lib/save-to-disk'
import {FITS_PHONE_MEMORY_BYTES} from '@/lib/streams'

import {type FileEntry, type FolderScope} from './listing'
import {downloadStoredFile, writeStoredFile} from './transfer'
import {useRefetchListings} from './use-entry-mutations'

/**
 * Downloads a file — decrypting it as it comes when the key opened it, as it
 * is on the server otherwise. The download lives in the page, so the browser
 * asks before the tab is closed while it runs.
 *
 *     click ─┬ a large file, and the browser can write a chosen file → «save as» ─┬ chosen → written as it comes, toast
 *            │                                                                   └ dialog closed → nothing
 *            └ otherwise → gathered in memory → the browser's download
 *     refused (404, network, does not decrypt) → toast, the list read again
 *     a fault → the page's error screen
 */
export function DownloadButton({
  scope,
  file,
}: {
  scope: FolderScope
  file: FileEntry
}) {
  // `percent` is `null` while the server gave no size.
  const [progress, setProgress] = useState<{percent: number | null} | null>(
    null,
  )
  const [failure, setFailure] = useState<{error: unknown} | null>(null)
  const refetch = useRefetchListings()
  if (failure) throw failure.error

  const download = async () => {
    const options = {
      connection: scope.connection,
      key: scope.masterKey,
      folder: scope.path,
      file,
      onProgress: (fraction: number) =>
        setProgress({percent: Math.round(fraction * 100)}),
    }
    try {
      // Gathered in memory such a file may not fit it. The dialog opens only from the click itself.
      const destination =
        (file.sizeBytes ?? 0) > FITS_PHONE_MEMORY_BYTES && writesChosenFile()
          ? await chooseFileToWrite({suggestedName: file.name})
          : undefined
      if (destination === null) return
      setProgress({percent: null})
      await askBeforeClosingTab(async () => {
        if (!destination)
          return saveFileToDisk(await downloadStoredFile(options))
        await writeStoredFile({...options, destination})
        // Nothing on the page shows a file written where the person chose.
        toast.success(`Файл «${file.name}» сохранён`)
      })
    } catch (error) {
      const message = failureMessage(error)
      if (message === null) return setFailure({error})
      // The file may be gone or renamed: the list shows what is there now.
      refetch()
      toast.error(`Не удалось скачать «${file.name}»`, {description: message})
    } finally {
      setProgress(null)
    }
  }

  return (
    <Button
      variant="outline"
      disabled={progress !== null}
      onClick={() => void download()}
      aria-label={`Скачать: ${file.name}`}>
      {progress ? <Spinner /> : <DownloadIcon />}
      {progress?.percent != null ? `${progress.percent}%` : 'Скачать'}
    </Button>
  )
}
