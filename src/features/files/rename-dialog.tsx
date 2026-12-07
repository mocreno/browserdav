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
import {Field, FieldError, FieldLabel} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {Spinner} from '@/components/ui/spinner'
import {failureMessage} from '@/features/errors/failure-message'

import {type Entry} from './entries'
import {type FolderScope} from './listing'
import {useMoveEntry} from './use-entry-mutations'

type RenameDialogProps = {
  scope: FolderScope
  entry: Entry
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A new name for a file or a folder, in the same folder.
 *
 *     «Сохранить» ─┬ the same name → closes
 *                  ├ renamed → closes; the list shows the new name
 *                  └ refused (taken, too long, a name the server refuses) → under the field
 */
export function RenameDialog({
  scope,
  entry,
  open,
  onOpenChange,
}: RenameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <RenameForm
          scope={scope}
          entry={entry}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({
  scope,
  entry,
  onDone,
}: {
  scope: FolderScope
  entry: Entry
  onDone: () => void
}) {
  const id = useId()
  const rename = useMoveEntry(scope.connection, scope.masterKey, scope.path)
  const error = failureMessage(rename.error)

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('name')
    const name = typeof value === 'string' ? value.trim() : ''
    if (name === entry.name) return onDone()
    rename.mutate({item: entry, to: scope.path, name}, {onSuccess: onDone})
  }

  return (
    <form onSubmit={submit} className="grid gap-6">
      <DialogHeader className="pr-10">
        <DialogTitle className="text-lg">
          {entry.kind === 'folder'
            ? 'Переименовать папку'
            : 'Переименовать файл'}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          Сейчас: «{entry.name}»
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={error !== null || undefined}>
        <FieldLabel htmlFor={`${id}-name`}>Новое имя</FieldLabel>
        <Input
          id={`${id}-name`}
          name="name"
          defaultValue={entry.name}
          autoComplete="off"
          aria-invalid={error !== null || undefined}
          // The name is selected without its extension: typing replaces only the name.
          onFocus={event => {
            const dot = event.target.value.lastIndexOf('.')
            event.target.setSelectionRange(
              0,
              entry.kind === 'file' && dot > 0
                ? dot
                : event.target.value.length,
            )
          }}
        />
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Отмена</Button>
        </DialogClose>
        <Button type="submit" disabled={rename.isPending}>
          {rename.isPending && <Spinner />}
          Сохранить
        </Button>
      </DialogFooter>
    </form>
  )
}
