import {useState, type ReactNode} from 'react'

import {useAtomValue, useSetAtom} from 'jotai'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {Button} from '@/components/ui/button'
import {archivesWritingAtom} from '@/features/archive/use-folder-archive'
import {uploadRunningAtom} from '@/features/files/use-uploads'

import {connectionAtom, masterKeyAtom} from './session'

/**
 * «Отключиться» forgets the connection and the key. It unmounts a running
 * upload or archive, which stops it, so then the person is asked first.
 *
 *     disconnect ─┬ nothing running → done at once
 *                 └ an upload or an archive running → dialog ─┬ confirmed → done
 *                                                             └ «Продолжить работу» → nothing
 */
export function useSessionControls(): {
  disconnect: () => void
  /** Render it once beside the button that calls `disconnect`. */
  dialog: ReactNode
} {
  const setMasterKey = useSetAtom(masterKeyAtom)
  const setConnection = useSetAtom(connectionAtom)
  const uploading = useAtomValue(uploadRunningAtom)
  const archiving = useAtomValue(archivesWritingAtom) > 0
  const [asking, setAsking] = useState(false)

  const end = () => {
    setAsking(false)
    setMasterKey(null)
    setConnection(null)
  }

  const dialog = (
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Отключиться от сервера?</AlertDialogTitle>
          <AlertDialogDescription>
            {uploading && 'Файлы ещё загружаются — загрузка прервётся. '}
            {archiving && 'Архив ещё сохраняется — он не сохранится.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Продолжить работу</AlertDialogCancel>
          <Button variant="destructive" onClick={end}>
            Отключиться
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return {
    disconnect: () => (uploading || archiving ? setAsking(true) : end()),
    dialog,
  }
}
