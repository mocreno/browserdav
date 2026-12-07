import {useId, useState, type FormEvent} from 'react'

import {useQuery} from '@tanstack/react-query'
import {FolderIcon} from 'lucide-react'
import {toast} from 'sonner'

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
import {FieldError} from '@/components/ui/field'
import {Label} from '@/components/ui/label'
import {RadioGroup, RadioGroupItem} from '@/components/ui/radio-group'
import {Spinner} from '@/components/ui/spinner'
import {failureMessage} from '@/features/errors/failure-message'
import {type DavPath} from '@/lib/webdav'

import {type Entry} from './entries'
import {folderNameOf, ROOT_FOLDER_NAME} from './folder-route'
import {folderTreeQuery, type FolderScope} from './listing'
import {useMoveEntry} from './use-entry-mutations'

type MoveDialogProps = {
  scope: FolderScope
  entry: Entry
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Another folder for a file or a folder.
 *
 *     folders listed ─┬ nowhere else to go → says so
 *                     └ a folder chosen → «Переместить» ─┬ moved → closes, toast: the row is gone
 *                                                         └ refused (412, 403, …) → under the list
 */
export function MoveDialog({
  scope,
  entry,
  open,
  onOpenChange,
}: MoveDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
        <DialogHeader className="pr-10">
          <DialogTitle className="text-lg wrap-anywhere">
            Переместить «{entry.name}»
          </DialogTitle>
          <DialogDescription>
            Выберите папку, куда переместить.
          </DialogDescription>
        </DialogHeader>
        <MoveForm
          scope={scope}
          entry={entry}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

const samePath = (a: DavPath, b: DavPath) =>
  a.length === b.length && a.every((name, index) => name === b[index])

const insidePath = (path: DavPath, ancestor: DavPath) =>
  path.length >= ancestor.length &&
  ancestor.every((name, index) => name === path[index])

function MoveForm({
  scope,
  entry,
  onDone,
}: {
  scope: FolderScope
  entry: Entry
  onDone: () => void
}) {
  const id = useId()
  const tree = useQuery(folderTreeQuery(scope.connection))
  const move = useMoveEntry(scope.connection, scope.masterKey, scope.path)
  const [target, setTarget] = useState<string | null>(null)

  if (!tree.data)
    return (
      <output className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        Загружаем список папок…
      </output>
    )

  // A folder can't go into itself or into a folder inside it.
  const ownPath = [...scope.path, entry.name]
  const destinations = [
    {name: ROOT_FOLDER_NAME, path: [] as DavPath, depth: -1},
    ...tree.data,
  ].filter(
    destination =>
      entry.kind === 'file' || !insidePath(destination.path, ownPath),
  )

  if (destinations.every(destination => samePath(destination.path, scope.path)))
    return (
      <>
        <p>
          Переместить некуда: других папок пока нет. Сначала создайте папку
          кнопкой «Создать папку».
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Закрыть</Button>
          </DialogClose>
        </DialogFooter>
      </>
    )

  const keyOf = (path: DavPath) => JSON.stringify(path)
  const chosen = destinations.find(
    destination => keyOf(destination.path) === target,
  )

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!chosen) return
    move.mutate(
      {item: entry, to: chosen.path, name: entry.name},
      {
        // The row leaves the list: the toast says where it went.
        onSuccess: () => {
          toast.success(`Перемещено в папку «${folderNameOf(chosen.path)}»`, {
            description: entry.name,
          })
          onDone()
        },
      },
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-6">
      <RadioGroup
        value={target ?? ''}
        onValueChange={setTarget}
        aria-label="Папка, куда переместить"
        className="max-h-80 gap-0 overflow-y-auto rounded-lg border p-1">
        {destinations.map(destination => {
          const key = keyOf(destination.path)
          const current = samePath(destination.path, scope.path)
          return (
            <Label
              key={key}
              htmlFor={`${id}-${key}`}
              style={{
                paddingLeft: `${0.75 + Math.min(destination.depth + 1, 6) * 1.25}rem`,
              }}
              className="flex min-h-11 items-center gap-3 rounded-md py-2 pr-3 leading-snug font-normal hover:bg-muted has-data-[state=checked]:bg-muted has-disabled:cursor-not-allowed has-disabled:text-muted-foreground has-disabled:hover:bg-transparent">
              <RadioGroupItem
                id={`${id}-${key}`}
                value={key}
                disabled={current}
              />
              <FolderIcon className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 wrap-anywhere">
                {destination.name}
                {current && ' (сейчас здесь)'}
              </span>
            </Label>
          )
        })}
      </RadioGroup>
      {move.error && <FieldError>{failureMessage(move.error)}</FieldError>}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Отмена</Button>
        </DialogClose>
        <Button type="submit" disabled={!chosen || move.isPending}>
          {move.isPending && <Spinner />}
          Переместить
        </Button>
      </DialogFooter>
    </form>
  )
}
