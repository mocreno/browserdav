import {useId, useState} from 'react'

import {
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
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
import {Field, FieldDescription, FieldLabel} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {Spinner} from '@/components/ui/spinner'
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/components/ui/tabs'
import {deriveMasterKey} from '@/features/encryption/crypto'

import {NewPhraseDialog} from './new-phrase-dialog'
import {hiddenTextClassName, PhraseFields} from './phrase-fields'
import {joinSeedParts, SEED_PART_COUNT, SEED_PART_LENGTH} from './seed-phrase'

type Method = 'phrase' | 'password'

// A background tab gets no animation frames: the timer keeps the key coming.
const nextPaint = () =>
  new Promise<void>(resolve => {
    requestAnimationFrame(() => setTimeout(resolve, 0))
    setTimeout(resolve, 200)
  })

type KeyDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onKey: (key: CryptoKey) => void
}

/**
 * Phrase or password → the key. Nothing typed here leaves the browser.
 *
 *     «Применить» ─┬ phrase tab, a part shorter than 8 → says so, focus on it
 *                  ├ password tab, empty → says so
 *                  └ otherwise → Argon2 (seconds) → `onKey`, closes
 *     «Создать новую фразу» → generator dialog → «Использовать эту фразу» → Argon2 → `onKey`, closes
 *     Argon2 fails to load → the page's error screen
 */
export function KeyDialog({open, onOpenChange, onKey}: KeyDialogProps) {
  const [deriving, setDeriving] = useState(false)
  // Argon2 that fails to load is a fault, not the person's mistake.
  const [failure, setFailure] = useState<{error: unknown} | null>(null)
  if (failure) throw failure.error

  const derive = async (secret: string) => {
    setDeriving(true)
    try {
      // Argon2 holds the main thread for seconds: the waiting text is painted first.
      await nextPaint()
      onKey(await deriveMasterKey(secret.trim()))
      onOpenChange(false)
    } catch (error) {
      setFailure({error})
    } finally {
      setDeriving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        // The key being made would arrive after the dialog is gone.
        if (!deriving) onOpenChange(next)
      }}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl">
        {/* Content unmounts when closed: nothing typed stays. */}
        <KeyForm deriving={deriving} onSecret={secret => void derive(secret)} />
      </DialogContent>
    </Dialog>
  )
}

function KeyForm({
  deriving,
  onSecret,
}: {
  deriving: boolean
  onSecret: (secret: string) => void
}) {
  const id = useId()
  const [method, setMethod] = useState<Method>('phrase')
  const [parts, setParts] = useState<string[]>(() =>
    Array.from({length: SEED_PART_COUNT}, () => ''),
  )
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [generatorOpen, setGeneratorOpen] = useState(false)

  const submit = (form: HTMLFormElement) => {
    if (method === 'phrase') {
      const incomplete = parts.findIndex(part => part.length < SEED_PART_LENGTH)
      if (incomplete !== -1) {
        setError(
          `Заполните все ${SEED_PART_COUNT} частей фразы, по ${SEED_PART_LENGTH} знаков в каждой.`,
        )
        const fields = form.querySelectorAll<HTMLInputElement>(
          'input[aria-label^="Часть"]',
        )
        fields[incomplete]?.focus()
        return
      }
    } else if (!password.trim()) {
      setError('Введите пароль шифрования.')
      document.getElementById(`${id}-password`)?.focus()
      return
    }
    setError(null)
    onSecret(method === 'phrase' ? joinSeedParts(parts) : password)
  }

  return (
    <>
      <DialogHeader className="pr-10">
        <DialogTitle className="text-lg">Ключ шифрования</DialogTitle>
        <DialogDescription>
          Введите фразу или пароль. Файлы, зашифрованные ими, расшифруются, а
          новые будут загружаться зашифрованными. Фраза и пароль остаются на
          этом устройстве и на сервер не отправляются.
        </DialogDescription>
      </DialogHeader>
      <form
        id={`${id}-form`}
        noValidate
        onSubmit={event => {
          event.preventDefault()
          submit(event.currentTarget)
        }}>
        <Tabs
          value={method}
          onValueChange={value => {
            setMethod(value as Method)
            setError(null)
          }}
          className="gap-5">
          <TabsList className="w-full">
            <TabsTrigger value="phrase">Фраза</TabsTrigger>
            <TabsTrigger value="password">Пароль</TabsTrigger>
          </TabsList>
          <TabsContent value="phrase">
            <PhraseFields
              parts={parts}
              onChange={setParts}
              onCreate={() => setGeneratorOpen(true)}
              invalid={error !== null}
            />
          </TabsContent>
          <TabsContent value="password" className="flex flex-col gap-5">
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>Фраза надёжнее пароля</AlertTitle>
              <AlertDescription>
                Насколько надёжно зашифрованы файлы, зависит от сложности
                пароля: чем он длиннее и необычнее, тем лучше.
              </AlertDescription>
            </Alert>
            <Field>
              <FieldLabel htmlFor={`${id}-password`}>
                Пароль шифрования
              </FieldLabel>
              <div className="flex gap-2">
                <Input
                  id={`${id}-password`}
                  aria-invalid={error !== null || undefined}
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-form-type="other"
                  className={
                    passwordVisible ? 'font-mono' : hiddenTextClassName
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={passwordVisible}
                  onClick={() => setPasswordVisible(!passwordVisible)}>
                  {passwordVisible ? <EyeOffIcon /> : <EyeIcon />}
                  {passwordVisible ? 'Скрыть' : 'Показать'}
                </Button>
              </div>
              <FieldDescription>
                Не путайте с паролем от сервера: этот пароль шифрует файлы.
              </FieldDescription>
            </Field>
          </TabsContent>
        </Tabs>
        {error && (
          <p role="alert" className="mt-4 text-destructive">
            {error}
          </p>
        )}
      </form>
      <Alert>
        <KeyRoundIcon />
        <AlertTitle>Ключ нельзя восстановить</AlertTitle>
        <AlertDescription>
          Если потерять фразу или пароль, зашифрованные ими файлы не откроет
          никто — ни вы, ни владелец сервера. Запишите их на бумаге и храните
          вместе с важными документами.
        </AlertDescription>
      </Alert>
      <p className="text-muted-foreground">
        Ключ живёт только в этой вкладке: после обновления страницы его нужно
        ввести снова.
      </p>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Отмена</Button>
        </DialogClose>
        <Button type="submit" form={`${id}-form`} disabled={deriving}>
          {deriving ? <Spinner /> : <KeyRoundIcon />}
          {deriving ? 'Готовим ключ…' : 'Применить'}
        </Button>
      </DialogFooter>
      <NewPhraseDialog
        open={generatorOpen}
        onOpenChange={setGeneratorOpen}
        deriving={deriving}
        onUse={onSecret}
      />
    </>
  )
}
