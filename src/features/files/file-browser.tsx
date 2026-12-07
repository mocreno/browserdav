import {useRef, useState, type DragEvent} from 'react'

import {useQuery} from '@tanstack/react-query'
import {Link} from '@tanstack/react-router'
import {useSetAtom} from 'jotai'
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  FileArchiveIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  FolderXIcon,
  UploadIcon,
} from 'lucide-react'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {Skeleton} from '@/components/ui/skeleton'
import {ArchiveDialog} from '@/features/archive/archive-dialog'
import {useFolderArchive} from '@/features/archive/use-folder-archive'
import {failureMessage, isFault} from '@/features/errors/failure-message'
import {KeyMismatchAlert} from '@/features/key/key-mismatch-alert'
import {enteringKeyAtom} from '@/features/session/session'
import {useDelayPassed} from '@/hooks/use-delay-passed'
import {plural} from '@/lib/format'
import {cn} from '@/lib/utils'
import {DavStatusError} from '@/lib/webdav'

import {droppedFiles, type ChosenFile} from './chosen-files'
import {CreateFolderDialog} from './create-folder-dialog'
import {FileTable} from './file-table'
import {FolderBreadcrumb} from './folder-breadcrumb'
import {folderNameOf, ROOT_FOLDER_NAME} from './folder-route'
import {
  folderListingQuery,
  type FolderListing,
  type FolderScope,
} from './listing'
import {StorageUsage} from './storage-usage'
import {
  ReplaceFileDialog,
  UploadButton,
  UploadProgressCard,
} from './upload-controls'
import {useUploads} from './use-uploads'

/**
 * The open folder: where it is, what can be done in it, what it holds, and
 * how full the server is. Files and folders can also be dropped onto it.
 * With the encryption key applied (in the header) the files it opens are
 * shown decrypted and new ones are uploaded encrypted.
 */
export function FileBrowser({scope}: {scope: FolderScope}) {
  const listing = useQuery({
    ...folderListingQuery(scope.connection, scope.masterKey, scope.path),
    throwOnError: isFault,
  })
  const data = listing.data
  const name = folderNameOf(scope.path)
  const uploads = useUploads(scope, data)
  const archive = useFolderArchive({
    context: scope,
    folder: scope.path,
    name,
    modifiedAt: null,
  })
  const [creating, setCreating] = useState(false)
  const setEnteringKey = useSetAtom(enteringKeyAtom)
  const dropZone = useFileDrop(files => uploads.choose(files))
  const empty = data && data.folders.length === 0 && data.files.length === 0
  const keyOpenedNone =
    scope.masterKey !== null &&
    data !== undefined &&
    data.files.some(file => file.state === 'encrypted') &&
    !data.files.some(file => file.state === 'decrypted')

  return (
    <div className="flex flex-col gap-4">
      {scope.path.length > 0 && <FolderBreadcrumb path={scope.path} />}
      <UploadProgressCard uploads={uploads} />
      {keyOpenedNone && (
        <KeyMismatchAlert onEnterAgain={() => setEnteringKey(true)} />
      )}

      <Card
        {...dropZone.props}
        className={cn(
          'relative gap-0 py-0',
          dropZone.dragging && 'ring-2 ring-primary',
        )}>
        <CardHeader className="gap-1.5 border-b py-5">
          <CardTitle>
            <h1 className="text-xl font-semibold wrap-anywhere">{name}</h1>
          </CardTitle>
          <CardDescription>{data ? summaryOf(data) : '\u00a0'}</CardDescription>
        </CardHeader>
        {data && (
          <div className="flex flex-col gap-3 border-b bg-muted/40 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap gap-2">
              <UploadButton uploads={uploads} />
              <UploadButton uploads={uploads} folder />
              <Button variant="outline" onClick={() => setCreating(true)}>
                <FolderPlusIcon />
                Создать папку
              </Button>
              {!empty && (
                <Button variant="outline" onClick={archive.start}>
                  <FileArchiveIcon />
                  Скачать архивом
                </Button>
              )}
            </div>
            {scope.masterKey && (
              <p className="text-muted-foreground">
                Ключ шифрования применён: новые файлы загружаются
                зашифрованными. Названия папок не шифруются.
              </p>
            )}
          </div>
        )}
        <CardContent className="px-0">
          {listing.error ? (
            <ListingFailure error={listing.error} />
          ) : !data ? (
            <ListingPlaceholder />
          ) : empty ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderOpenIcon />
                </EmptyMedia>
                <EmptyTitle>Эта папка пуста</EmptyTitle>
                <EmptyDescription>
                  Загрузите файлы или создайте папку кнопками выше. Можно и
                  перетащить сюда файлы или папку.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <FileTable scope={scope} listing={data} />
          )}
        </CardContent>
        {data?.quota && (
          <CardFooter className="border-t py-4 text-muted-foreground">
            <StorageUsage quota={data.quota} />
          </CardFooter>
        )}
        {dropZone.dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-background/85 p-6 text-center text-lg font-medium">
            <span className="flex items-center gap-2">
              <UploadIcon className="size-5" />
              Отпустите, чтобы загрузить в «{name}»
            </span>
          </div>
        )}
      </Card>

      <CreateFolderDialog
        // A dialog belongs to the folder it was opened in.
        key={scope.path.join('/')}
        scope={scope}
        open={creating}
        onOpenChange={setCreating}
      />
      <ReplaceFileDialog uploads={uploads} />
      <ArchiveDialog archive={archive} folderName={name} />
    </div>
  )
}

const summaryOf = ({folders, files}: FolderListing) =>
  folders.length + files.length === 0
    ? 'Пока ничего нет'
    : [
        folders.length > 0 &&
          `${folders.length} ${plural(folders.length, ['папка', 'папки', 'папок'])}`,
        files.length > 0 &&
          `${files.length} ${plural(files.length, ['файл', 'файла', 'файлов'])}`,
      ]
        .filter(Boolean)
        .join(', ')

/** Rows that stand in for the list once it is slow to come. */
function ListingPlaceholder() {
  const shown = useDelayPassed()
  if (!shown) return <div className="h-40" />
  return (
    <output className="flex flex-col gap-4 px-4 py-5 sm:px-6">
      <span className="sr-only">Загружаем папку…</span>
      {[0, 1, 2].map(row => (
        <div key={row} className="flex items-center gap-3">
          <Skeleton className="size-5 rounded-md" />
          <Skeleton className="h-5 flex-1" />
          <Skeleton className="h-9 w-28" />
        </div>
      ))}
    </output>
  )
}

/** The folder did not open: gone, or the server refused. */
function ListingFailure({error}: {error: Error}) {
  if (error instanceof DavStatusError && error.status === 404)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderXIcon />
          </EmptyMedia>
          <EmptyTitle>Папка не найдена</EmptyTitle>
          <EmptyDescription>Её удалили или переименовали.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" asChild>
            <Link to="/">
              <ArrowLeftIcon />
              Вернуться в «{ROOT_FOLDER_NAME}»
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    )
  return (
    <div className="p-4 sm:p-6">
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Папка не открылась</AlertTitle>
        <AlertDescription>{failureMessage(error)}</AlertDescription>
      </Alert>
    </div>
  )
}

/**
 * Files and folders dropped onto an element. Children fire their own enter
 * and leave events, so the drag is counted rather than flagged.
 */
function useFileDrop(onFiles: (files: ChosenFile[]) => void) {
  const depth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const carriesFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes('Files')
  return {
    dragging,
    props: {
      onDragEnter: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        depth.current++
        setDragging(true)
      },
      onDragLeave: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setDragging(false)
      },
      onDragOver: (event: DragEvent) => {
        if (carriesFiles(event)) event.preventDefault()
      },
      onDrop: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        void droppedFiles(event.dataTransfer).then(onFiles)
      },
    },
  }
}
