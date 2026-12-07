import {PersonFacingError} from '@/lib/person-facing-error'
import {
  DavMalformedAnswer,
  DavNoAnswer,
  DavStatusError,
  DavUnreachable,
  type DavMethod,
} from '@/lib/webdav'

const nameTaken =
  'Здесь уже есть папка или файл с таким именем. Выберите другое имя.'
const nameRefused =
  'Сервер не принял такое имя. Попробуйте другое — короче и без особых знаков.'
const notWebdav =
  'По этому адресу нет папки WebDAV. Проверьте адрес — его даёт тот, кто обслуживает сервер.'

/** What a status means for each request, in words the person can act on. */
const byMethod: Record<DavMethod, Partial<Record<number, string>>> = {
  PROPFIND: {
    200: notWebdav,
    400: notWebdav,
    403: 'Сервер не разрешает открыть эту папку с вашим логином.',
    404: 'Такой папки на сервере нет: её удалили, переименовали или в адресе ошибка.',
    405: notWebdav,
    501: notWebdav,
  },
  MKCOL: {
    400: nameRefused,
    405: nameTaken,
    409: 'Папки, в которой вы создаёте новую, больше нет. Список обновлён.',
  },
  PUT: {
    400: nameRefused,
    405: 'Здесь уже есть папка с таким именем.',
    409: 'Папки, в которую вы добавляете файл, больше нет. Список обновлён.',
    413: 'Сервер не принимает такие большие файлы.',
  },
  MOVE: {
    400: nameRefused,
    409: 'Папки, куда вы перемещаете, больше нет. Список обновлён.',
    412: nameTaken,
    // RFC 4918 9.9.4: the server does not take `Destination` for its own
    // address — set up behind a proxy that changes the address, it never will.
    502: 'Сервер не смог переместить: он настроен с ошибкой. Сообщите об этом тому, кто обслуживает сервер.',
  },
  GET: {},
  DELETE: {
    409: 'Сервер не смог удалить это сейчас. Список обновлён — попробуйте ещё раз.',
  },
}

const byStatus: Partial<Record<number, string>> = {
  401: 'Логин или пароль не подходят. Проверьте их и попробуйте снова.',
  403: 'Сервер не разрешил это действие.',
  404: 'Этого уже нет на сервере: файл или папку удалили или переместили. Список обновлён.',
  423: 'Файл или папка сейчас заняты другой программой. Закройте её или попробуйте через несколько минут.',
  429: 'Сервер просит подождать: слишком много запросов подряд. Попробуйте через несколько минут.',
  507: 'На сервере не хватает места. Удалите ненужные файлы и попробуйте снова.',
}

const serverTrouble =
  'У сервера сейчас неполадки. Попробуйте через несколько минут.'

/**
 * Words for a failure the person can act on, or `null` for a fault of the
 * app or the server: those go to the page's error screen.
 *
 *     PersonFacingError → its own message
 *     DavUnreachable → no network or a wrong address
 *     DavNoAnswer → the server does not answer
 *     DavMalformedAnswer ─┬ of PROPFIND → no WebDAV folder at this address
 *                         └ of another request → the server has trouble
 *     DavStatusError ─┬ meaning of the status for this method (405 of MKCOL — name taken)
 *                     ├ meaning of the status for any method (401, 403, 404, 423, 429, 507)
 *                     ├ any other 5xx → the server has trouble
 *                     └ anything else → null
 *     anything else → null
 */
export function failureMessage(error: unknown): string | null {
  if (error instanceof PersonFacingError) return error.message
  if (error instanceof DavUnreachable)
    return 'Не удалось связаться с сервером. Проверьте подключение к интернету и адрес сервера.'
  if (error instanceof DavNoAnswer)
    return 'Сервер не отвечает. Попробуйте через несколько минут.'
  if (error instanceof DavMalformedAnswer)
    return error.method === 'PROPFIND' ? notWebdav : serverTrouble
  if (!(error instanceof DavStatusError)) return null
  return (
    byMethod[error.method][error.status] ??
    byStatus[error.status] ??
    (error.status >= 500 && error.status <= 599 ? serverTrouble : null)
  )
}

/** For `throwOnError` of queries and mutations: faults go to the error screen. */
export const isFault = (error: Error) => failureMessage(error) === null
