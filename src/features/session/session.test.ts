import {getDefaultStore} from 'jotai'
import {expect, test, vi} from 'vitest'

import {failureMessage} from '@/features/errors/failure-message'
import {
  DavMalformedAnswer,
  DavNoAnswer,
  DavStatusError,
  DavUnreachable,
} from '@/lib/webdav'

import {
  AddressRejected,
  connect,
  connectionAtom,
  disconnectIfSignedOut,
  disconnectReasonAtom,
  folderUrlOf,
  signInFieldsOfUrl,
} from './session'

const rootListing = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/webdav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`

function serverAnswering(status: number, body = rootListing) {
  const fetch = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(new Response(body, {status})),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const typed = {
  address: ' files.example/webdav ',
  login: ' anna ',
  password: ' пароль с пробелами ',
}

test('connecting lists the folder with the login and the password as typed', async () => {
  const fetch = serverAnswering(207)
  expect(await connect(typed)).toEqual({
    baseUrl: 'https://files.example/webdav/',
    login: 'anna',
    password: ' пароль с пробелами ',
  })
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe('https://files.example/webdav/')
  expect(init.method).toBe('PROPFIND')
  expect(init.headers).toMatchObject({
    depth: '1',
    authorization: `Basic ${btoa(
      String.fromCharCode(
        ...new TextEncoder().encode('anna: пароль с пробелами '),
      ),
    )}`,
  })
})

test('an address gets a scheme and a slash; a path is on this site; other text is no address', () => {
  expect(folderUrlOf('http://localhost:8080/files')).toBe(
    'http://localhost:8080/files/',
  )
  expect(folderUrlOf('/files')).toBe('http://localhost:3000/files/')
  expect(folderUrlOf('ftp://files.example/')).toBeNull()
  expect(folderUrlOf('https://')).toBeNull()
})

test('an address that is no address is said so before any request', async () => {
  const fetch = serverAnswering(207)
  const error = await connect({...typed, address: 'https://'}).catch(
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(AddressRejected)
  expect(failureMessage(error)).toMatch(/не похоже на адрес/)
  expect(fetch).not.toHaveBeenCalled()
})

/** A line made by the recipe in the README. */
function lineWithCredentials(address: string, login: string, password: string) {
  const url = new URL(address)
  url.username = encodeURIComponent(login)
  url.password = encodeURIComponent(password)
  return url.href
}

test('one line fills the address, the login and the password; the address keeps neither', () => {
  expect(
    signInFieldsOfUrl('https://anna:secret@example.com:8443/files/'),
  ).toEqual({
    address: 'https://example.com:8443/files/',
    login: 'anna',
    password: 'secret',
  })
  expect(signInFieldsOfUrl('http://anna@localhost:8080/files/')).toEqual({
    address: 'http://localhost:8080/files/',
    login: 'anna',
    password: '',
  })
  expect(signInFieldsOfUrl('https://example.com/files/')).toEqual({
    address: 'https://example.com/files/',
    login: '',
    password: '',
  })
})

test.each([
  ['anna', '100%'],
  ['anna', 'a%41b'],
  ['ан@на:1/2 %', "p@ss:w/rd 100% пароль #?!*'()"],
])('login %j and password %j come back as they were', (login, password) => {
  const line = lineWithCredentials(
    'https://example.com/files/',
    login,
    password,
  )
  expect(signInFieldsOfUrl(line)).toEqual({
    address: 'https://example.com/files/',
    login,
    password,
  })
})

test('spaces and line breaks around the line are dropped', () => {
  expect(
    signInFieldsOfUrl(' \n\thttps://anna:secret@example.com/files/\r\n '),
  ).toEqual({
    address: 'https://example.com/files/',
    login: 'anna',
    password: 'secret',
  })
})

test.each([
  '',
  '   ',
  'anna secret',
  'example.com/files/',
  'ftp://anna:secret@example.com/files/',
  'javascript:alert(1)',
  'mailto:anna@example.com',
  // Broken percent-encoding: no line the recipe makes.
  'https://anna:100%@example.com/files/',
  'https://anna%zz:secret@example.com/files/',
  'https://anna:x%E2%82@example.com/files/',
])('%j fills no field', text => {
  expect(signInFieldsOfUrl(text)).toBeNull()
})

test.each([
  [401, /Логин или пароль не подходят/],
  [404, /Такой папки на сервере нет/],
  [405, /нет папки WebDAV/],
  [200, /нет папки WebDAV/],
  [503, /неполадки/],
])('a PROPFIND answered %i is explained', async (status, message) => {
  serverAnswering(status, '')
  const error = await connect(typed).catch((caught: unknown) => caught)
  expect(error).toEqual(new DavStatusError('PROPFIND', status))
  expect(failureMessage(error)).toMatch(message)
})

test('nothing answering the address is explained', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  const error = await connect(typed).catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(DavUnreachable)
  expect(failureMessage(error)).toMatch(/Не удалось связаться с сервером/)
})

test('an answer that means nothing to the person is a fault', async () => {
  serverAnswering(418, '')
  const error = await connect(typed).catch((caught: unknown) => caught)
  expect(failureMessage(error)).toBeNull()
})

test('the same status means what the method makes of it', () => {
  expect(failureMessage(new DavStatusError('MKCOL', 405))).toMatch(
    /уже есть папка или файл/,
  )
  expect(failureMessage(new DavStatusError('PUT', 405))).toMatch(
    /уже есть папка с таким именем/,
  )
  expect(failureMessage(new DavStatusError('MOVE', 412))).toMatch(
    /уже есть папка или файл/,
  )
  expect(failureMessage(new DavStatusError('MOVE', 409))).toMatch(
    /куда вы перемещаете/,
  )
  expect(failureMessage(new DavStatusError('MOVE', 502))).toMatch(
    /настроен с ошибкой/,
  )
  expect(failureMessage(new DavStatusError('DELETE', 409))).toMatch(
    /не смог удалить/,
  )
  expect(failureMessage(new DavNoAnswer('PROPFIND'))).toBe(
    'Сервер не отвечает. Попробуйте через несколько минут.',
  )
  expect(failureMessage(new DavMalformedAnswer('PROPFIND'))).toMatch(
    /нет папки WebDAV/,
  )
  expect(failureMessage(new DavMalformedAnswer('MOVE'))).toMatch(/неполадки/)
  expect(failureMessage(new DavStatusError('DELETE', 423))).toMatch(
    /другой программой/,
  )
  expect(failureMessage(new DavStatusError('PUT', 507))).toMatch(
    /не хватает места/,
  )
  expect(failureMessage(new DavStatusError('GET', 400))).toBeNull()
})

test('a 401 in the middle of work closes the connection; while signing in it does not', () => {
  const store = getDefaultStore()
  disconnectIfSignedOut(new DavStatusError('PROPFIND', 401))
  expect(store.get(disconnectReasonAtom)).toBeNull()

  store.set(connectionAtom, {
    baseUrl: 'https://files.example/webdav/',
    login: 'anna',
    password: 'x',
  })
  disconnectIfSignedOut(new DavStatusError('PUT', 401))
  expect(store.get(connectionAtom)).toBeNull()
  expect(store.get(disconnectReasonAtom)).toMatch(/Войдите снова/)
})
