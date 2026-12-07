import {
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react'

import {useMutation} from '@tanstack/react-query'
import {useAtom, useSetAtom} from 'jotai'
import {
  CircleAlertIcon,
  ClipboardPasteIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  LogInIcon,
  TriangleAlertIcon,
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
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {Spinner} from '@/components/ui/spinner'
import {failureMessage, isFault} from '@/features/errors/failure-message'
import {InstallAppButton} from '@/pwa/install-app-button'

import {
  connect,
  connectionAtom,
  disconnectReasonAtom,
  lastSignInAtom,
  signInFieldsOfUrl,
  type SignInFields,
} from './session'

type FieldName = keyof SignInFields

const fieldNames = ['address', 'login', 'password'] as const

const missingText: Record<FieldName, string> = {
  address: 'Введите адрес сервера',
  login: 'Введите логин',
  password: 'Введите пароль',
}

/** Why «Вставить из буфера обмена» filled nothing. */
type PasteProblem = 'clipboard-unreadable' | 'no-connection-line'

/** The fields of a URL with a login or a password in it; a plain address is not such a line. */
function credentialsLineOf(text: string): SignInFields | null {
  const fields = signInFieldsOfUrl(text)
  return fields?.login || fields?.password ? fields : null
}

/**
 * Address of a WebDAV folder, login and password. A sign-in form, so the
 * browser may offer to remember them. Starts with the last connection of
 * this tab, or with the address and login of the link that opened the app.
 * One line with all three fills them (README, «Данные для подключения
 * одной строкой»); the person still presses «Подключиться». A pasted line
 * is a whole connection: it replaces all three fields and takes every error
 * of the form away; anything else in the clipboard changes nothing.
 *
 *     «Вставить из буфера обмена» ─┬ the browser gives no clipboard → how to paste by hand, focus on the address
 *                                  ├ no URL with a login or a password in it → what the line looks like
 *                                  └ such a URL → replaces the three fields
 *     paste into the address ─┬ a URL with a login or a password → replaces the three fields
 *                             └ anything else → pasted as usual
 *     submit ─┬ a login or a password in the address → moved to their fields first
 *             ├ a field empty → says which, under it
 *             ├ the folder lists → the key screen
 *             ├ no address, 401, 404, not WebDAV, unreachable → the reason under the form
 *             └ anything else → the page's error screen
 */
export function SignInCard() {
  const id = useId()
  const setConnection = useSetAtom(connectionAtom)
  const [reason, setReason] = useAtom(disconnectReasonAtom)
  const [lastSignIn, setLastSignIn] = useAtom(lastSignInAtom)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [missing, setMissing] = useState<FieldName | null>(null)
  const [pasteProblem, setPasteProblem] = useState<PasteProblem | null>(null)
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({})
  const signIn = useMutation({
    mutationFn: connect,
    onSuccess: (connection, {address, login}) => {
      setReason(null)
      setLastSignIn({address, login})
      setConnection(connection)
    },
    throwOnError: isFault,
  })

  const showPasted = (line: SignInFields) => {
    // What the fields held belongs to another connection: a password the line lacks is emptied too.
    for (const name of fieldNames) inputs.current[name]!.value = line[name]
    setPasteProblem(null)
    setMissing(null)
    signIn.reset()
    fieldNames
      .map(name => inputs.current[name])
      .find(input => input?.value === '')
      ?.focus()
  }

  const pasteFromClipboard = async () => {
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      // No permission or no clipboard API: the person pastes by hand.
      setPasteProblem('clipboard-unreadable')
      inputs.current.address!.focus()
      return
    }
    const line = credentialsLineOf(text)
    if (line) showPasted(line)
    else setPasteProblem('no-connection-line')
  }

  const pasteIntoAddress = (event: ClipboardEvent<HTMLInputElement>) => {
    setPasteProblem(null)
    const line = credentialsLineOf(event.clipboardData.getData('text'))
    // A plain address is pasted as usual.
    if (!line) return
    event.preventDefault()
    showPasted(line)
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPasteProblem(null)
    // fetch refuses a URL with credentials; typed into the address, they move to their fields.
    const typedLine = credentialsLineOf(inputs.current.address!.value)
    if (typedLine)
      for (const name of fieldNames)
        if (typedLine[name]) inputs.current[name]!.value = typedLine[name]
    const form = new FormData(event.currentTarget)
    const value = (name: FieldName) => {
      const field = form.get(name)
      return typeof field === 'string' ? field : ''
    }
    // Spaces may belong to a password; around an address or a login they are a slip.
    const fields = {
      address: value('address').trim(),
      login: value('login').trim(),
      password: value('password'),
    }
    const empty = fieldNames.find(name => fields[name] === '')
    setMissing(empty ?? null)
    if (!empty) return signIn.mutate(fields)
    signIn.reset()
    inputs.current[empty]!.focus()
  }

  const fieldProps = (name: FieldName) => ({
    id: `${id}-${name}`,
    name,
    'aria-invalid': missing === name || undefined,
  })

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 md:mt-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl font-semibold">Подключение к серверу</h1>
          </CardTitle>
          <CardDescription>
            Адрес папки на сервере WebDAV, логин и пароль выдаёт тот, кто
            обслуживает ваш сервер.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form id={`${id}-form`} noValidate onSubmit={submit}>
            <FieldGroup className="gap-6">
              {reason && (
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>Нужно войти снова</AlertTitle>
                  <AlertDescription>{reason}</AlertDescription>
                </Alert>
              )}
              <div className="flex flex-col items-start gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void pasteFromClipboard()}>
                  <ClipboardPasteIcon />
                  Вставить из буфера обмена
                </Button>
                <p className="text-sm text-muted-foreground">
                  Заполнит адрес, логин и пароль, если вы скопировали их одной
                  строкой.
                </p>
                {pasteProblem === 'clipboard-unreadable' && (
                  <Alert>
                    <InfoIcon />
                    <AlertTitle>Вставьте в поле «Адрес сервера»</AlertTitle>
                    <AlertDescription>
                      Браузер не дал прочитать буфер обмена. Курсор уже в поле:
                      нажмите Ctrl+V (на Mac — Cmd+V), а на телефоне подержите
                      палец на поле и выберите «Вставить». Логин и пароль
                      заполнятся сами.
                    </AlertDescription>
                  </Alert>
                )}
                {pasteProblem === 'no-connection-line' && (
                  <Alert variant="destructive">
                    <CircleAlertIcon />
                    <AlertTitle>
                      В буфере обмена нет данных для подключения
                    </AlertTitle>
                    <AlertDescription>
                      Скопируйте их целиком и нажмите кнопку снова. Это одна
                      строка такого вида:{' '}
                      <span className="break-all">
                        https://логин:пароль@example.com/files/
                      </span>
                    </AlertDescription>
                  </Alert>
                )}
              </div>
              <Field data-invalid={missing === 'address' || undefined}>
                <FieldLabel htmlFor={`${id}-address`}>Адрес сервера</FieldLabel>
                <Input
                  {...fieldProps('address')}
                  ref={input => {
                    inputs.current.address = input
                  }}
                  onPaste={pasteIntoAddress}
                  defaultValue={lastSignIn?.address}
                  placeholder="https://example.com/files/"
                  inputMode="url"
                  autoComplete="url"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                {missing === 'address' ? (
                  <FieldError>{missingText.address}</FieldError>
                ) : (
                  <FieldDescription>
                    Полный адрес папки, вместе с https://
                  </FieldDescription>
                )}
              </Field>
              <Field data-invalid={missing === 'login' || undefined}>
                <FieldLabel htmlFor={`${id}-login`}>Логин</FieldLabel>
                <Input
                  {...fieldProps('login')}
                  ref={input => {
                    inputs.current.login = input
                  }}
                  defaultValue={lastSignIn?.login}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                {missing === 'login' && (
                  <FieldError>{missingText.login}</FieldError>
                )}
              </Field>
              <Field data-invalid={missing === 'password' || undefined}>
                <FieldLabel htmlFor={`${id}-password`}>Пароль</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    {...fieldProps('password')}
                    ref={input => {
                      inputs.current.password = input
                    }}
                    type={passwordVisible ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    spellCheck={false}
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
                {missing === 'password' && (
                  <FieldError>{missingText.password}</FieldError>
                )}
              </Field>
              {signIn.error && (
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertTitle>Не удалось подключиться</AlertTitle>
                  <AlertDescription>
                    {failureMessage(signIn.error)}
                  </AlertDescription>
                </Alert>
              )}
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" form={`${id}-form`} disabled={signIn.isPending}>
            {signIn.isPending ? <Spinner /> : <LogInIcon />}
            Подключиться
          </Button>
        </CardFooter>
      </Card>
      <div className="flex justify-center empty:hidden">
        <InstallAppButton />
      </div>
    </div>
  )
}
