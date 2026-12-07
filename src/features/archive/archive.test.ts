import {afterEach, expect, test, vi} from 'vitest'

import {FILE_CHUNK_BYTES} from '@/features/encryption/crypto'
import {encryptFileBody} from '@/features/encryption/file-format'
import {encryptName} from '@/features/encryption/file-names'
import {FileDamaged} from '@/features/files/transfer'
import {DavStatusError, DavUnreachable, davUrl} from '@/lib/webdav'
import {readZip} from '@/test/read-zip'

import {
  chooseArchiveDestination,
  planFolderArchive,
  writeFolderArchive,
  type ArchivePlan,
  type ArchiveProgress,
} from './archive'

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

const MODIFIED = 'Tue, 24 Nov 2026 11:44:07 GMT'

/**
 * A WebDAV folder in memory: answers `Depth: 1` PROPFIND and GET as a
 * server would, and remembers what was asked.
 */
function fakeDav() {
  const folders = new Set<string>([''])
  const files = new Map<string, Uint8Array>()
  const requests: string[] = []
  /** GETs whose body breaks after the first slice. */
  const breaking = new Set<string>()

  const pathOf = (url: string) =>
    url
      .slice(connection.baseUrl.length)
      .split('/')
      .filter(Boolean)
      .map(decodeURIComponent)
      .join('/')
  const hrefOf = (path: string, folder: boolean) =>
    new URL(
      davUrl(
        connection,
        path ? path.split('/') : [],
        folder ? 'folder' : 'file',
      ),
    ).pathname
  const response = (href: string, props: string) =>
    `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
  const childrenOf = (path: string) =>
    [...folders, ...files.keys()].filter(
      each =>
        each !== '' &&
        each.slice(0, each.lastIndexOf('/') + 1) === (path ? `${path}/` : '') &&
        (path === '' ? !each.includes('/') : true),
    )

  const fetch = vi.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const path = pathOf(url)
    const headers = new Headers(init.headers)
    requests.push(`${method} ${path} ${headers.get('depth') ?? ''}`.trim())
    if (method === 'PROPFIND') {
      if (!folders.has(path))
        return Promise.resolve(new Response(null, {status: 404}))
      const members = childrenOf(path).map(child =>
        folders.has(child)
          ? response(
              hrefOf(child, true),
              `<d:resourcetype><d:collection/></d:resourcetype><d:getlastmodified>${MODIFIED}</d:getlastmodified>`,
            )
          : response(
              hrefOf(child, false),
              `<d:resourcetype/><d:getcontentlength>${files.get(child)!.length}</d:getcontentlength><d:getlastmodified>${MODIFIED}</d:getlastmodified>`,
            ),
      )
      const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${response(hrefOf(path, true), '<d:resourcetype><d:collection/></d:resourcetype>')}${members.join('')}</d:multistatus>`
      return Promise.resolve(new Response(xml, {status: 207}))
    }
    const content = files.get(path)
    if (!content) return Promise.resolve(new Response(null, {status: 404}))
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (init.signal?.aborted) return controller.error(init.signal.reason)
        if (sent > 0 && breaking.has(path))
          return controller.error(new TypeError('connection reset'))
        if (sent >= content.length) return controller.close()
        controller.enqueue(content.slice(sent, sent + 100_003))
        sent += 100_003
      },
    })
    return Promise.resolve(new Response(body, {status: 200}))
  })

  return {
    fetch,
    requests,
    breaking,
    folder(...path: string[]) {
      folders.add(path.join('/'))
    },
    async encrypted(
      key: CryptoKey,
      path: string[],
      name: string,
      content: Uint8Array<ArrayBuffer>,
    ) {
      const stored = await encryptName(key, name)
      const ciphertext = await encryptFileBody(key, new Blob([content]))
      files.set(
        [...path, stored].join('/'),
        new Uint8Array(await ciphertext.arrayBuffer()),
      )
      return stored
    },
    plain(path: string[], name: string, content: Uint8Array) {
      files.set([...path, name].join('/'), content)
    },
    remove(path: string[]) {
      files.delete(path.join('/'))
    },
    sizeOnServer: () =>
      [...files.values()].reduce((sum, each) => sum + each.length, 0),
  }
}

const text = (value: string) => new TextEncoder().encode(value)
const patterned = (length: number) =>
  Uint8Array.from({length}, (_, index) => (index * 13) % 256)

afterEach(() => vi.unstubAllGlobals())

/** The destination the archive is written into, remembering how it ended. */
function memoryDestination() {
  const chunks: Uint8Array[] = []
  const ended: string[] = []
  const writable = new WritableStream<Uint8Array<ArrayBuffer>>({
    write: chunk => {
      chunks.push(chunk)
    },
    close: () => {
      ended.push('closed')
    },
    abort: () => {
      ended.push('aborted')
    },
  })
  return {writable, ended, bytes: () => Buffer.concat(chunks)}
}

async function planOf(key: CryptoKey | null) {
  return planFolderArchive({
    connection,
    key,
    folder: ['Проекты'],
    name: 'Проекты',
    modifiedAt: null,
  })
}

test('a folder becomes an archive of what its list shows, walked one Depth: 1 PROPFIND per folder', async () => {
  const key = await randomKey()
  const dav = fakeDav()
  vi.stubGlobal('fetch', dav.fetch)
  const letter = patterned(FILE_CHUNK_BYTES + 12_345)
  dav.folder('Проекты')
  dav.folder('Проекты', 'Документы')
  dav.folder('Проекты', 'Документы', 'Счета #3')
  dav.folder('Проекты', 'Пустая папка')
  dav.folder('Проекты', 'Чужие')
  await dav.encrypted(key, ['Проекты', 'Документы'], 'Заметки.txt', letter)
  await dav.encrypted(
    key,
    ['Проекты', 'Документы', 'Счета #3'],
    'счёт от 05.12.pdf',
    text('%PDF счёт'),
  )
  const otherKeyName = await dav.encrypted(
    await randomKey(),
    ['Проекты', 'Чужие'],
    'чужой.txt',
    text('чужое'),
  )
  dav.plain(['Проекты'], 'Открытый #2.txt', text('без шифрования'))
  // Two files of one name and one differing only in case: a failed replacement leaves such.
  await dav.encrypted(key, ['Проекты'], 'Отчёт.txt', text('первый'))
  await dav.encrypted(key, ['Проекты'], 'Отчёт.txt', text('второй'))
  await dav.encrypted(key, ['Проекты'], 'ОТЧЁТ.txt', text('третий'))
  await dav.encrypted(key, ['Проекты'], 'пустой.txt', new Uint8Array())

  const plan = await planOf(key)
  expect(plan.fileName).toBe('Проекты.zip')
  expect(plan.totalBytes).toBe(dav.sizeOnServer())

  const progress: ArchiveProgress[] = []
  const destination = memoryDestination()
  await writeFolderArchive({
    connection,
    plan,
    destination: destination.writable,
    onProgress: each => progress.push(each),
  })

  expect(destination.ended).toEqual(['closed'])
  const {entries} = readZip(destination.bytes())
  const contents = Object.fromEntries(
    entries.map(entry => [entry.name, entry.content.toString('utf8')]),
  )
  expect(Object.keys(contents)).toEqual([
    'Проекты/',
    'Проекты/Документы/',
    'Проекты/Документы/Счета #3/',
    'Проекты/Пустая папка/',
    'Проекты/Чужие/',
    'Проекты/Открытый #2.txt',
    'Проекты/Отчёт.txt',
    'Проекты/Отчёт (2).txt',
    'Проекты/ОТЧЁТ (3).txt',
    'Проекты/пустой.txt',
    'Проекты/Документы/Заметки.txt',
    'Проекты/Документы/Счета #3/счёт от 05.12.pdf',
    `Проекты/Чужие/${otherKeyName}`,
  ])
  // Another key's file goes in as it is on the server: still encrypted.
  const otherKeyEntry = entries.at(-1)!.content
  expect(otherKeyEntry.subarray(1, 4).toString()).toBe('ENC')
  expect(otherKeyEntry.includes('чужое')).toBe(false)
  expect(contents['Проекты/Открытый #2.txt']).toBe('без шифрования')
  expect(
    [contents['Проекты/Отчёт.txt'], contents['Проекты/Отчёт (2).txt']].sort(),
  ).toEqual(['второй', 'первый'])
  expect(contents['Проекты/ОТЧЁТ (3).txt']).toBe('третий')
  expect(contents['Проекты/пустой.txt']).toBe('')
  expect(contents['Проекты/Документы/Счета #3/счёт от 05.12.pdf']).toBe(
    '%PDF счёт',
  )
  expect(
    entries.find(entry => entry.name === 'Проекты/Документы/Заметки.txt')!
      .content,
  ).toEqual(Buffer.from(letter))

  const propfinds = dav.requests.filter(each => each.startsWith('PROPFIND'))
  expect(propfinds).toHaveLength(5)
  expect(propfinds.every(each => each.endsWith(' 1'))).toBe(true)
  expect(dav.requests.filter(each => each.startsWith('GET'))).toHaveLength(8)
  expect(progress.at(-1)).toMatchObject({
    position: 8,
    receivedBytes: plan.totalBytes,
  })
})

test('without a key every file goes into the archive as it is on the server', async () => {
  const dav = fakeDav()
  vi.stubGlobal('fetch', dav.fetch)
  dav.folder('Проекты')
  const storedName = await dav.encrypted(
    await randomKey(),
    ['Проекты'],
    'Заметки.txt',
    text('тайное'),
  )
  dav.plain(['Проекты'], 'Открытый.txt', text('без шифрования'))

  const plan = await planOf(null)
  const destination = memoryDestination()
  await writeFolderArchive({
    connection,
    plan,
    destination: destination.writable,
  })

  const {entries} = readZip(destination.bytes())
  expect(entries.map(entry => entry.name).sort()).toEqual(
    ['Проекты/', `Проекты/${storedName}`, 'Проекты/Открытый.txt'].sort(),
  )
  const encrypted = entries.find(entry => entry.name.endsWith(storedName))!
  expect(encrypted.content.length).toBe(dav.sizeOnServer() - 27)
  expect(encrypted.content.includes('тайное')).toBe(false)
})

async function failingArchive(
  breakIt: (dav: ReturnType<typeof fakeDav>, stored: string) => void,
) {
  const key = await randomKey()
  const dav = fakeDav()
  vi.stubGlobal('fetch', dav.fetch)
  dav.folder('Проекты')
  await dav.encrypted(key, ['Проекты'], 'А первый.txt', text('первый'))
  const stored = await dav.encrypted(
    key,
    ['Проекты'],
    'Б второй.bin',
    patterned(3 * FILE_CHUNK_BYTES),
  )
  await dav.encrypted(key, ['Проекты'], 'В третий.txt', text('третий'))
  const plan = await planOf(key)
  breakIt(dav, stored)
  const destination = memoryDestination()
  const progress: ArchiveProgress[] = []
  const written = writeFolderArchive({
    connection,
    plan,
    destination: destination.writable,
    onProgress: each => progress.push(each),
  })
  return {written, destination, dav, progress}
}

test.each([
  {
    what: 'a file deleted meanwhile',
    breakIt: (dav: ReturnType<typeof fakeDav>, stored: string) =>
      dav.remove(['Проекты', stored]),
    error: new DavStatusError('GET', 404),
  },
  {
    what: 'a connection that breaks mid-file',
    breakIt: (dav: ReturnType<typeof fakeDav>, stored: string) =>
      dav.breaking.add(`Проекты/${stored}`),
    error: new DavUnreachable(),
  },
  {
    what: 'a file that does not decrypt',
    breakIt: (dav: ReturnType<typeof fakeDav>, stored: string) =>
      dav.plain(['Проекты'], stored, text('не зашифрованный файл')),
    error: new FileDamaged(),
  },
])(
  '$what stops the archive at that file and leaves no archive',
  async ({breakIt, error}) => {
    const {written, destination, dav, progress} = await failingArchive(breakIt)

    await expect(written).rejects.toEqual(error)
    expect(destination.ended).toEqual(['aborted'])
    expect(progress.at(-1)).toMatchObject({fileName: 'Б второй.bin'})
    // The third file is never asked for.
    expect(dav.requests.filter(each => each.startsWith('GET'))).toHaveLength(2)
  },
)

test('cancelling stops the download and leaves no archive', async () => {
  const key = await randomKey()
  const dav = fakeDav()
  vi.stubGlobal('fetch', dav.fetch)
  dav.folder('Проекты')
  await dav.encrypted(
    key,
    ['Проекты'],
    'большой.bin',
    patterned(4 * FILE_CHUNK_BYTES),
  )
  const plan = await planOf(key)
  const controller = new AbortController()
  const destination = memoryDestination()

  await expect(
    writeFolderArchive({
      connection,
      plan,
      destination: destination.writable,
      signal: controller.signal,
      onProgress: ({receivedBytes}) => {
        if (receivedBytes > 0) controller.abort()
      },
    }),
  ).rejects.toMatchObject({name: 'AbortError'})
  expect(destination.ended).toEqual(['aborted'])
})

const tinyPlan = (fileName: string): ArchivePlan => ({
  fileName,
  folders: [{entryPath: ['Пустая'], modifiedAt: null}],
  key: null,
  files: [],
  totalBytes: 0,
})

test('without a file picker the archive gathers in memory and is saved as a download', async () => {
  const saved: {name: string; blob: Blob}[] = []
  const blobs = new Map<string, Blob>()
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    blobs.set(`blob:${blobs.size}`, blob as Blob)
    return `blob:${blobs.size - 1}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({name: this.download, blob: blobs.get(this.href)!})
  })

  const destination = await chooseArchiveDestination('Пустая.zip')
  expect(destination?.intoChosenFile).toBe(false)
  await writeFolderArchive({
    connection,
    plan: tinyPlan('Пустая.zip'),
    destination: destination!.writable,
  })
  expect(saved).toEqual([])
  destination!.complete()

  expect(saved.map(each => each.name)).toEqual(['Пустая.zip'])
  const archive = new Uint8Array(await saved[0]!.blob.arrayBuffer())
  expect(readZip(archive).entries.map(entry => entry.name)).toEqual(['Пустая/'])
})

test('with a file picker the archive goes into the chosen file; closing the dialog chooses nothing', async () => {
  const written = memoryDestination()
  const picker = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
    .mockResolvedValueOnce({
      createWritable: () => Promise.resolve(written.writable),
    })
  vi.stubGlobal('showSaveFilePicker', picker)

  expect(await chooseArchiveDestination('Пустая.zip')).toBeNull()
  const destination = await chooseArchiveDestination('Пустая.zip')
  expect(picker).toHaveBeenLastCalledWith(
    expect.objectContaining({suggestedName: 'Пустая.zip'}),
  )
  expect(destination?.intoChosenFile).toBe(true)
  await writeFolderArchive({
    connection,
    plan: tinyPlan('Пустая.zip'),
    destination: destination!.writable,
  })
  expect(written.ended).toEqual(['closed'])
  expect(readZip(written.bytes()).entries).toHaveLength(1)
})

test('no name can put an entry outside the folder the archive is unpacked into', async () => {
  const key = await randomKey()
  const dav = fakeDav()
  vi.stubGlobal('fetch', dav.fetch)
  dav.folder('Проекты')
  // Names of this key are whatever was encrypted, by this app or another.
  await dav.encrypted(key, ['Проекты'], '..\\..\\выход.txt', text('a'))
  await dav.encrypted(key, ['Проекты'], '..', text('b'))
  await dav.encrypted(key, ['Проекты'], 'a/b.txt', text('c'))

  const plan = await planFolderArchive({
    connection,
    key,
    folder: ['Проекты'],
    name: '..',
    modifiedAt: null,
  })
  const destination = memoryDestination()
  await writeFolderArchive({
    connection,
    plan,
    destination: destination.writable,
  })
  const names = readZip(destination.bytes()).entries.map(entry => entry.name)
  expect(plan.fileName).toBe('_.zip')
  expect(names).toHaveLength(4)
  for (const name of names)
    for (const segment of name.replace(/\/$/, '').split('/'))
      expect(segment).not.toMatch(/^\.\.?$|\\/)
  expect(names.toSorted()).toEqual(
    ['_/', '_/.._.._выход.txt', '_/_', '_/a_b.txt'].toSorted(),
  )
})
