import {toast} from 'sonner'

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
import {Spinner} from '@/components/ui/spinner'
import {failureMessage} from '@/features/errors/failure-message'

import {type Entry} from './entries'
import {type FolderScope} from './listing'
import {useDeleteEntry} from './use-entry-mutations'

type DeleteDialogProps = {
  scope: FolderScope
  entry: Entry
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Asks before deleting: nothing comes back.
 *
 *     «Удалить» ─┬ deleted → closes; the row is gone
 *                ├ refused (423, 403, …) → closes, toast with the reason
 *                └ a fault → the page's error screen
 */
export function DeleteDialog({
  scope,
  entry,
  open,
  onOpenChange,
}: DeleteDialogProps) {
  const deleteEntry = useDeleteEntry(scope.connection, scope.path)
  const folder = entry.kind === 'folder'

  const confirm = () =>
    deleteEntry.mutate(entry, {
      onSuccess: () => onOpenChange(false),
      onError: error => {
        onOpenChange(false)
        const message = failureMessage(error)
        if (message !== null)
          toast.error(`Не удалось удалить «${entry.name}»`, {
            description: message,
          })
      },
    })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {folder
              ? `Удалить папку «${entry.name}»?`
              : `Удалить файл «${entry.name}»?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {folder
              ? 'Папка удалится с сервера вместе со всем содержимым. Восстановить его будет нельзя.'
              : 'Файл удалится с сервера навсегда.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteEntry.isPending}>
            Отмена
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={deleteEntry.isPending}
            onClick={confirm}>
            {deleteEntry.isPending && <Spinner />}
            Удалить
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
