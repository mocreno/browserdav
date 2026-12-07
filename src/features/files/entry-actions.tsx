import {useState} from 'react'

import {
  ChevronDownIcon,
  FileArchiveIcon,
  FolderInputIcon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react'

import {Button} from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {type FolderArchive} from '@/features/archive/use-folder-archive'

import {DeleteDialog} from './delete-dialog'
import {type Entry} from './entries'
import {type FolderScope} from './listing'
import {MoveDialog} from './move-dialog'
import {RenameDialog} from './rename-dialog'

type Opened = 'rename' | 'move' | 'delete' | null

/** «Действия» of one row: a menu whose items open their dialogs. */
export function EntryActions({
  scope,
  entry,
  archive,
}: {
  scope: FolderScope
  entry: Entry
  /** A folder's row also downloads the folder as an archive. */
  archive?: FolderArchive
}) {
  const [opened, setOpened] = useState<Opened>(null)
  // The name of a file left encrypted is its ciphertext: a new one would break it.
  const renamable = !(entry.kind === 'file' && entry.state === 'encrypted')
  const dialogProps = (dialog: Exclude<Opened, null>) => ({
    scope,
    entry,
    open: opened === dialog,
    onOpenChange: (open: boolean) => setOpened(open ? dialog : null),
  })

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label={`Действия: ${entry.name}`}>
            Действия
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {archive && (
            <DropdownMenuItem onSelect={archive.start}>
              <FileArchiveIcon />
              Скачать архивом
            </DropdownMenuItem>
          )}
          {renamable && (
            <DropdownMenuItem onSelect={() => setOpened('rename')}>
              <PencilIcon />
              Переименовать
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setOpened('move')}>
            <FolderInputIcon />
            Переместить
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setOpened('delete')}>
            <Trash2Icon />
            Удалить
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameDialog {...dialogProps('rename')} />
      <MoveDialog {...dialogProps('move')} />
      <DeleteDialog {...dialogProps('delete')} />
    </>
  )
}
