import {useId, type FormEvent} from 'react'

import {Button} from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {Spinner} from '@/components/ui/spinner'
import {failureMessage} from '@/features/errors/failure-message'

import {folderNameOf} from './folder-route'
import {type FolderScope} from './listing'
import {useCreateFolderMutation} from './use-entry-mutations'

type CreateFolderDialogProps = {
  scope: FolderScope
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A new folder inside the open one.
 *
 *     «Создать» ─┬ made → closes; the folder shows in the list
 *                └ refused (empty, taken, a name the server refuses) → under the field
 */
export function CreateFolderDialog({
  scope,
  open,
  onOpenChange,
}: CreateFolderDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <CreateFolderForm scope={scope} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function CreateFolderForm({
  scope,
  onDone,
}: {
  scope: FolderScope
  onDone: () => void
}) {
  const id = useId()
  const create = useCreateFolderMutation(scope.connection, scope.path)
  const error = failureMessage(create.error)

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('name')
    create.mutate(typeof value === 'string' ? value.trim() : '', {
      onSuccess: onDone,
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-6">
      <DialogHeader className="pr-10">
        <DialogTitle className="text-lg">Создать папку</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          Внутри папки «{folderNameOf(scope.path)}».
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={error !== null || undefined}>
        <FieldLabel htmlFor={`${id}-name`}>Название папки</FieldLabel>
        <Input
          id={`${id}-name`}
          name="name"
          autoComplete="off"
          placeholder="Например: Фотографии"
          aria-invalid={error !== null || undefined}
        />
        {error && <FieldError>{error}</FieldError>}
        {scope.masterKey && (
          <FieldDescription>
            Названия папок не шифруются: сервер их видит. Не пишите в них ничего
            секретного.
          </FieldDescription>
        )}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Отмена</Button>
        </DialogClose>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending && <Spinner />}
          Создать
        </Button>
      </DialogFooter>
    </form>
  )
}
