import {Link} from '@tanstack/react-router'
import {FileIcon, FolderIcon, LockIcon, LockOpenIcon} from 'lucide-react'

import {Badge} from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {ArchiveDialog} from '@/features/archive/archive-dialog'
import {useFolderArchive} from '@/features/archive/use-folder-archive'
import {formatSize} from '@/lib/format'
import {formatMomentDate} from '@/lib/time'
import {cn} from '@/lib/utils'

import {DownloadButton} from './download-button'
import {storedNameOf} from './entries'
import {EntryActions} from './entry-actions'
import {folderSearch} from './folder-route'
import {
  type FileEntry,
  type FolderEntry,
  type FolderListing,
  type FolderScope,
} from './listing'

/**
 * Folders first, then files, each by name. On a phone the size and the
 * date go under the name. A file this client encrypted is marked: «Расшифрован»
 * when the entered key opened it, «Зашифрован» otherwise — then its name is
 * the one on the server.
 */
export function FileTable({
  scope,
  listing,
}: {
  scope: FolderScope
  listing: FolderListing
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-4 text-muted-foreground sm:pl-6">
            Имя
          </TableHead>
          <TableHead className="hidden text-muted-foreground lg:table-cell">
            Размер
          </TableHead>
          <TableHead className="hidden text-muted-foreground lg:table-cell">
            Изменён
          </TableHead>
          <TableHead className="pr-4 text-right sm:pr-6">
            <span className="sr-only">Действия</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {listing.folders.map(folder => (
          <FolderRow
            key={`folder:${folder.name}`}
            scope={scope}
            folder={folder}
          />
        ))}
        {listing.files.map(file => (
          <FileRow
            key={`file:${storedNameOf(file)}`}
            scope={scope}
            file={file}
          />
        ))}
      </TableBody>
    </Table>
  )
}

function FolderRow({scope, folder}: {scope: FolderScope; folder: FolderEntry}) {
  const archive = useFolderArchive({
    context: scope,
    folder: [...scope.path, folder.name],
    name: folder.name,
    modifiedAt: folder.modifiedAt,
  })
  return (
    <TableRow>
      <TableCell className="pl-4 whitespace-normal sm:pl-6">
        <div className="flex items-center gap-3">
          <FolderIcon className="size-5 shrink-0 fill-muted-foreground/15 text-muted-foreground" />
          <div className="min-w-0">
            <Link
              to="/"
              search={folderSearch([...scope.path, folder.name])}
              className="inline-flex min-h-10 items-center font-medium wrap-anywhere underline-offset-4 hover:underline">
              {folder.name}
            </Link>
            {folder.modifiedAt && (
              <p className="text-muted-foreground lg:hidden">
                {formatMomentDate(folder.modifiedAt)}
              </p>
            )}
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden text-muted-foreground lg:table-cell">
        —
      </TableCell>
      <TableCell className="hidden text-muted-foreground lg:table-cell">
        {folder.modifiedAt ? formatMomentDate(folder.modifiedAt) : '—'}
      </TableCell>
      <TableCell className="pr-4 text-right sm:pr-6">
        <EntryActions scope={scope} entry={folder} archive={archive} />
        <ArchiveDialog archive={archive} folderName={folder.name} />
      </TableCell>
    </TableRow>
  )
}

function FileRow({scope, file}: {scope: FolderScope; file: FileEntry}) {
  const details = [
    file.sizeBytes !== null && formatSize(file.sizeBytes),
    file.modifiedAt && formatMomentDate(file.modifiedAt),
  ].filter(Boolean)
  return (
    <TableRow>
      <TableCell className="py-3 pl-4 whitespace-normal sm:pl-6">
        <div className="flex items-center gap-3">
          <FileIcon className="size-5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col gap-1">
            {/* An encrypted name is long and says nothing: two lines of it are enough. */}
            <span
              className={cn(
                'wrap-anywhere',
                file.state === 'encrypted'
                  ? 'line-clamp-2 text-muted-foreground'
                  : 'font-medium',
              )}>
              {file.name}
            </span>
            {(details.length > 0 || file.state !== 'plain') && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {details.length > 0 && (
                  <span className="text-muted-foreground lg:hidden">
                    {details.join(' · ')}
                  </span>
                )}
                {file.state === 'decrypted' && (
                  <Badge variant="outline">
                    <LockOpenIcon />
                    Расшифрован
                  </Badge>
                )}
                {file.state === 'encrypted' && (
                  <Badge variant="secondary">
                    <LockIcon />
                    {scope.masterKey
                      ? 'Зашифрован другим ключом'
                      : 'Зашифрован'}
                  </Badge>
                )}
              </div>
            )}
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden text-muted-foreground tabular-nums lg:table-cell">
        {file.sizeBytes !== null ? formatSize(file.sizeBytes) : '—'}
      </TableCell>
      <TableCell className="hidden text-muted-foreground lg:table-cell">
        {file.modifiedAt ? formatMomentDate(file.modifiedAt) : '—'}
      </TableCell>
      <TableCell className="pr-4 sm:pr-6">
        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:justify-end">
          <DownloadButton scope={scope} file={file} />
          <EntryActions scope={scope} entry={file} />
        </div>
      </TableCell>
    </TableRow>
  )
}
