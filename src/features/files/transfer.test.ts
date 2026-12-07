import {afterEach, expect, test, vi} from 'vitest'

import {encryptFileBody} from '@/features/encryption/file-format'
import {DavStatusError} from '@/lib/webdav'

import {type FileEntry} from './listing'
import {uploadLocalFile, writeStoredFile} from './transfer'

const connection = {
  baseUrl: 'https://example.com/files/',
  login: 'anna',
  password: 'secret',
}

const randomKey = () =>
  crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, [
    'encrypt',
    'decrypt',
  ])

/** How the server takes a PUT: answers, breaks, or waits until cancelled. */
type PutOutcome = {status: number} | 'breaks' | 'waits'

/**
 * A server in the page's XHR and fetch: PUT through XHR as the app sends it,
 * DELETE through fetch, answered `deleteStatus`; both remembered.
 */
function server(put: PutOutcome, ...deleteStatuses: (number | 'breaks')[]) {
  const requests: string[] = []
  class ServerXhr extends EventTarget {
    upload = new EventTarget()
    status = 0
    private url = ''
    open(method: string, url: string) {
      this.url = url
      requests.push(`${method} ${url}`)
    }
    setRequestHeader() {}
    send() {
      queueMicrotask(() => {
        if (put === 'waits') return
        if (put === 'breaks') return this.dispatchEvent(new Event('error'))
        this.status = put.status
        this.dispatchEvent(new Event('load'))
      })
    }
    abort() {
      this.dispatchEvent(new Event('abort'))
    }
  }
  vi.stubGlobal('XMLHttpRequest', ServerXhr)
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url}`)
    const deleteStatus = deleteStatuses.shift() ?? 204
    return deleteStatus === 'breaks'
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(new Response(null, {status: deleteStatus}))
  })
  return requests
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const file = new File(['содержимое'], 'Заметки.txt', {type: 'text/plain'})

const upload = async (options: {replacing?: FileEntry; signal?: AbortSignal}) =>
  uploadLocalFile({
    connection,
    key: await randomKey(),
    folder: ['Проекты'],
    file,
    freeBytes: null,
    ...options,
  })

const uploadWithoutKey = (options: {replacing?: FileEntry}) =>
  uploadLocalFile({
    connection,
    key: null,
    folder: ['Проекты'],
    file,
    freeBytes: null,
    ...options,
  })

const putUrl = (requests: string[]) =>
  requests.find(each => each.startsWith('PUT '))!.slice('PUT '.length)

test.each([
  {put: 'breaks' as const, error: {name: 'DavUnreachable'}},
  {put: {status: 507}, error: {name: 'DavStatusError', status: 507}},
])(
  'a PUT that fails ($error.name) is followed by a DELETE of its name',
  async ({put, error}) => {
    const requests = server(put)
    await expect(upload({})).rejects.toMatchObject(error)
    expect(requests).toEqual([
      `PUT ${putUrl(requests)}`,
      `DELETE ${putUrl(requests)}`,
    ])
    expect(putUrl(requests)).toMatch(/\/files\/.+\.encrypted$/)
  },
)

test('a cancelled upload is removed too; a cleanup that fails leaves the cancel as it was', async () => {
  const requests = server('waits', 'breaks')
  const controller = new AbortController()
  const sent = upload({signal: controller.signal})
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  controller.abort()
  await expect(sent).rejects.toMatchObject({name: 'AbortError'})
  expect(requests).toEqual([
    `PUT ${putUrl(requests)}`,
    `DELETE ${putUrl(requests)}`,
  ])
})

const replaced: FileEntry = {
  kind: 'file',
  storedName: 'old.encrypted',
  name: 'Заметки.txt',
  state: 'decrypted',
  sizeBytes: 100,
  modifiedAt: null,
}

test('the replaced file already gone is a replacement done; another refusal is not', async () => {
  const requests = server({status: 201}, 404)
  await upload({replacing: replaced})
  expect(requests.at(-1)).toBe(
    'DELETE https://example.com/files/%D0%9F%D1%80%D0%BE%D0%B5%D0%BA%D1%82%D1%8B/old.encrypted',
  )

  server({status: 201}, 423)
  await expect(upload({replacing: replaced})).rejects.toEqual(
    new DavStatusError('DELETE', 423),
  )
})

test('a leftover still locked by its broken PUT is deleted once the lock is gone', async () => {
  const requests = server('breaks', 423, 423, 204)
  await expect(upload({})).rejects.toMatchObject({name: 'DavUnreachable'})
  expect(requests).toEqual([
    `PUT ${putUrl(requests)}`,
    ...Array.from({length: 3}, () => `DELETE ${putUrl(requests)}`),
  ])
})

const plainUrl = `https://example.com/files/${encodeURIComponent('Проекты')}/${encodeURIComponent('Заметки.txt')}`

test('without a key the file goes under its own name; a failed PUT of a new name is removed', async () => {
  const sent = server({status: 201})
  await uploadWithoutKey({})
  expect(sent).toEqual([`PUT ${plainUrl}`])

  const refused = server({status: 507})
  await expect(uploadWithoutKey({})).rejects.toMatchObject({status: 507})
  expect(refused).toEqual([`PUT ${plainUrl}`, `DELETE ${plainUrl}`])
})

test('without a key the PUT itself replaces the file of that name: nothing is deleted, even when it fails', async () => {
  const sameNamed: FileEntry = {
    kind: 'file',
    storedName: 'Заметки.txt',
    name: 'Заметки.txt',
    state: 'plain',
    sizeBytes: 100,
    modifiedAt: null,
  }
  const sent = server({status: 204})
  await uploadWithoutKey({replacing: sameNamed})
  expect(sent).toEqual([`PUT ${plainUrl}`])

  const broken = server('breaks')
  await expect(uploadWithoutKey({replacing: sameNamed})).rejects.toMatchObject({
    name: 'DavUnreachable',
  })
  expect(broken).toEqual([`PUT ${plainUrl}`])
})

function destinationInMemory() {
  const chunks: Uint8Array[] = []
  const ended: string[] = []
  const writable = new WritableStream<Uint8Array<ArrayBuffer>>({
    write: chunk => void chunks.push(chunk),
    close: () => void ended.push('closed'),
    abort: () => void ended.push('aborted'),
  })
  return {
    writable,
    ended,
    text: () => Buffer.concat(chunks).toString('utf8'),
  }
}

const stored: FileEntry = {
  kind: 'file',
  storedName: 'имя.encrypted',
  name: 'Заметки.txt',
  state: 'decrypted',
  sizeBytes: null,
  modifiedAt: null,
}

test('a file is written decrypted into the chosen file; one that does not decrypt is not written', async () => {
  const key = await randomKey()
  const encrypted = new Uint8Array(
    await (await encryptFileBody(key, file)).arrayBuffer(),
  )
  const options = {connection, key, folder: ['Проекты'], file: stored}

  vi.stubGlobal('fetch', () => Promise.resolve(new Response(encrypted)))
  const whole = destinationInMemory()
  await writeStoredFile({...options, destination: whole.writable})
  expect(whole.text()).toBe('содержимое')
  expect(whole.ended).toEqual(['closed'])

  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response('не зашифрованный файл')),
  )
  const broken = destinationInMemory()
  await expect(
    writeStoredFile({...options, destination: broken.writable}),
  ).rejects.toMatchObject({name: 'FileDamaged'})
  expect(broken.ended).toEqual(['aborted'])
})
