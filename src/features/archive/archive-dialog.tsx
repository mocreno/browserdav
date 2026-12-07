import {CircleAlertIcon, DownloadIcon, TriangleAlertIcon} from 'lucide-react'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {Progress} from '@/components/ui/progress'
import {Spinner} from '@/components/ui/spinner'
import {formatSize, plural} from '@/lib/format'

import {type ArchivePlan} from './archive'
import {type FolderArchive} from './use-folder-archive'

/** «В архив «Фото.zip» войдут 3 файла (12 МБ).» */
function contentsOf({fileName, files, totalBytes}: ArchivePlan): string {
  const count = files.length
  const size = totalBytes === null ? '' : ` (${formatSize(totalBytes)})`
  return `В архив «${fileName}» ${plural(count, ['войдёт', 'войдут', 'войдут'])} ${count} ${plural(count, ['файл', 'файла', 'файлов'])}${size}.`
}

const leftEncrypted = ({files}: ArchivePlan) =>
  files.filter(({file}) => file.state === 'encrypted').length

/**
 * The archive of one folder, step by step: listing, ready, writing, failed.
 * Closing the dialog stops whatever runs; while bytes are written it closes
 * only by «Отменить».
 */
export function ArchiveDialog({
  archive,
  folderName,
}: {
  archive: FolderArchive
  folderName: string
}) {
  const {state, isWriting} = archive
  return (
    <Dialog
      open={archive.isOpen}
      onOpenChange={open => {
        if (!open) archive.close()
      }}>
      <DialogContent
        showCloseButton={!isWriting}
        onEscapeKeyDown={event => {
          if (isWriting) event.preventDefault()
        }}
        onInteractOutside={event => {
          if (isWriting) event.preventDefault()
        }}>
        <DialogHeader className="pr-10">
          <DialogTitle className="text-lg wrap-anywhere">
            Скачать «{folderName}» архивом
          </DialogTitle>
          <DialogDescription>
            Архив ZIP со всеми файлами папки и вложенных папок.
          </DialogDescription>
        </DialogHeader>

        {state.step === 'listing' && (
          <>
            <output className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <Spinner />
              Составляем список файлов…
              {state.foldersListed > 1 &&
                ` Просмотрено папок: ${state.foldersListed}`}
            </output>
            <DialogFooter>
              <Button variant="outline" onClick={archive.close}>
                Отменить
              </Button>
            </DialogFooter>
          </>
        )}

        {state.step === 'ready' && (
          <>
            <div className="flex flex-col gap-3">
              <p className="wrap-anywhere">{contentsOf(state.plan)}</p>
              {leftEncrypted(state.plan) > 0 && (
                <p className="text-muted-foreground">
                  Зашифрованные файлы ({leftEncrypted(state.plan)}) войдут в
                  архив как есть, без расшифровки.
                </p>
              )}
              {state.streamsToDisk && (
                <p className="text-muted-foreground">
                  Браузер спросит, куда сохранить архив.
                </p>
              )}
              {state.mayNotFitMemory && (
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>Большой архив</AlertTitle>
                  <AlertDescription>
                    Этот браузер сначала собирает архив целиком в памяти
                    устройства и только потом сохраняет. Для большой папки
                    памяти может не хватить — тогда скачивайте вложенные папки
                    по одной.
                  </AlertDescription>
                </Alert>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={archive.close}>
                Отмена
              </Button>
              {/* `save` from the click itself: the browser may show «save as». */}
              <Button onClick={archive.save}>
                <DownloadIcon />
                Сохранить архив
              </Button>
            </DialogFooter>
          </>
        )}

        {state.step === 'writing' && (
          <>
            <output className="flex flex-col gap-3">
              <p className="wrap-anywhere">
                {state.progress.position === 0
                  ? 'Сохраняем архив…'
                  : `Файл ${state.progress.position} из ${state.plan.files.length}: ${state.progress.fileName}`}
              </p>
              <div className="flex items-center gap-3">
                <Progress
                  value={state.percent}
                  aria-label="Ход сохранения архива"
                />
                {state.percent !== null && (
                  <span className="w-12 shrink-0 text-right tabular-nums">
                    {state.percent}%
                  </span>
                )}
              </div>
              {state.plan.totalBytes !== null && (
                <p className="text-muted-foreground">
                  Скачано {formatSize(state.progress.receivedBytes)} из{' '}
                  {formatSize(state.plan.totalBytes)}
                </p>
              )}
            </output>
            {/* A hidden tab stops the download: the phone pauses its pages. */}
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>Не закрывайте страницу</AlertTitle>
              <AlertDescription>
                Не закрывайте и не сворачивайте её, пока архив сохраняется.
              </AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={archive.close}>
                Отменить
              </Button>
            </DialogFooter>
          </>
        )}

        {state.step === 'failed' && (
          <>
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>Архив не сохранён</AlertTitle>
              <AlertDescription className="wrap-anywhere">
                {state.message}
              </AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={archive.close}>
                Закрыть
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
