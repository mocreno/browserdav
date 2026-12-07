import {useId} from 'react'

import {FolderUpIcon, UploadIcon} from 'lucide-react'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {Button, buttonVariants} from '@/components/ui/button'
import {Card, CardContent} from '@/components/ui/card'
import {Progress} from '@/components/ui/progress'
import {Spinner} from '@/components/ui/spinner'
import {cn} from '@/lib/utils'

import {pickedFiles, picksFolders} from './chosen-files'
import {type Uploads} from './use-uploads'

/**
 * A button that opens the system's picker of files, or of one whole folder
 * (`folder`; absent where the browser has no such picker). A label around a
 * hidden file input: the keyboard reaches the input, the person sees the
 * button.
 */
export function UploadButton({
  uploads,
  folder = false,
}: {
  uploads: Uploads
  folder?: boolean
}) {
  const id = useId()
  const busy = uploads.progress !== null
  if (folder && !picksFolders()) return null
  return (
    <label
      htmlFor={id}
      aria-disabled={busy || undefined}
      className={cn(
        buttonVariants({variant: folder ? 'outline' : 'default'}),
        'has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
        busy && 'pointer-events-none opacity-50',
      )}>
      {folder ? <FolderUpIcon /> : <UploadIcon />}
      {folder ? 'Загрузить папку' : 'Загрузить файлы'}
      <input
        id={id}
        type="file"
        {...(folder ? {webkitdirectory: ''} : {multiple: true})}
        disabled={busy}
        className="sr-only"
        onChange={event => {
          uploads.choose(pickedFiles(event.target.files))
          event.target.value = ''
        }}
      />
    </label>
  )
}

/** The running upload: which file, how far, and a way to stop it. */
export function UploadProgressCard({uploads}: {uploads: Uploads}) {
  const {progress} = uploads
  if (!progress) return null
  const {phase, fileName, position, total, percent} = progress
  return (
    <Card size="sm" className="animate-in fade-in-0">
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <output className="flex items-center gap-2 font-medium">
            <Spinner />
            {total > 1 ? `Загрузка: файл ${position} из ${total}` : 'Загрузка'}
          </output>
          <Button variant="outline" onClick={uploads.cancel}>
            Отменить загрузку
          </Button>
        </div>
        <p className="wrap-anywhere text-muted-foreground">
          {phase === 'encrypting' ? 'Шифруется' : 'Отправляется'}: {fileName}
        </p>
        <div className="flex items-center gap-3">
          <Progress value={percent} aria-label="Ход загрузки" />
          <span className="w-12 shrink-0 text-right tabular-nums">
            {percent}%
          </span>
        </div>
        {/* A hidden tab stops sending: the phone pauses its pages. */}
        <p className="text-muted-foreground">
          Не закрывайте и не сворачивайте страницу, пока идёт загрузка.
        </p>
      </CardContent>
    </Card>
  )
}

/** Asks about each chosen file named like one already in the folder. */
export function ReplaceFileDialog({uploads}: {uploads: Uploads}) {
  const {asking} = uploads
  return (
    <AlertDialog
      open={asking !== undefined}
      onOpenChange={open => {
        if (!open) uploads.answer(false)
      }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Заменить «{asking?.file.name}»?
          </AlertDialogTitle>
          <AlertDialogDescription>
            В этой папке уже есть файл с таким именем. Новый файл займёт его
            место, а прежний будет удалён без возможности вернуть.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => uploads.answer(false)}>
            Не заменять
          </Button>
          <Button onClick={() => uploads.answer(true)}>Заменить</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
