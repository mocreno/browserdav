import {afterEach, expect, test, vi} from 'vitest'

import {
  createFolder,
  DavMalformedAnswer,
  DavNoAnswer,
  DavStatusError,
  DavUnreachable,
  davUrl,
  deleteItem,
  downloadFile,
  listFolder,
  moveItem,
  parseListing,
  SHORT_REQUEST_MS,
  throwMultistatusFailure,
} from './webdav'

afterEach(() => {
  vi.useRealTimers()
})

const folderUrl = 'https://example.com/files/Фото/'

// A Depth 1 PROPFIND as an Apache-like server answers: `D:` prefix, absolute
// paths, the folder first with its quota, missing props in a 404 propstat.
const prefixedListing = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/files/%D0%A4%D0%BE%D1%82%D0%BE/</D:href>
    <D:propstat><D:prop>
      <D:resourcetype><D:collection/></D:resourcetype>
      <D:quota-used-bytes>2048</D:quota-used-bytes>
      <D:quota-available-bytes>1073739776</D:quota-available-bytes>
    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
    <D:propstat><D:prop><D:getcontentlength/></D:prop>
      <D:status>HTTP/1.1 404 Not Found</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/files/%D0%A4%D0%BE%D1%82%D0%BE/2026%20%D0%BB%D0%B5%D1%82%D0%BE/</D:href>
    <D:propstat><D:prop>
      <D:resourcetype><D:collection/></D:resourcetype>
      <D:getlastmodified>Tue, 24 Nov 2026 11:44:07 GMT</D:getlastmodified>
    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/files/%D0%A4%D0%BE%D1%82%D0%BE/a%23b%3Fc%25d%20%D1%8F.txt</D:href>
    <D:propstat><D:prop>
      <D:resourcetype/>
      <D:getcontentlength>2048</D:getcontentlength>
      <D:getlastmodified>Tue, 24 Nov 2026 11:44:15 GMT</D:getlastmodified>
    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/files/%D0%A4%D0%BE%D1%82%D0%BE/a%20&amp;%20b.txt</D:href>
    <D:propstat><D:prop>
      <D:resourcetype/><D:getcontentlength>0</D:getcontentlength>
    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>`

test('a listing gives the members without the folder itself, and the quota', () => {
  expect(parseListing(prefixedListing, folderUrl)).toEqual({
    quota: {usedBytes: 2048, freeBytes: 1073739776},
    entries: [
      {
        name: '2026 лето',
        kind: 'folder',
        sizeBytes: null,
        modifiedAt: '2026-11-24T11:44:07.000Z',
      },
      {
        name: 'a#b?c%d я.txt',
        kind: 'file',
        sizeBytes: 2048,
        modifiedAt: '2026-11-24T11:44:15.000Z',
      },
      {name: 'a & b.txt', kind: 'file', sizeBytes: 0, modifiedAt: null},
    ],
  })
})

// Another server: default namespace, absolute URLs, lower-case escapes, the
// folder last and without its slash, status lines without a reason phrase,
// optional props left out, no quota.
const unprefixedListing = `<?xml version="1.0" encoding="utf-8"?>
<multistatus xmlns="DAV:" xmlns:x="urn:example">
  <response>
    <href>https://example.com/files/%d0%a4%d0%be%d1%82%d0%be/notes.txt</href>
    <propstat><prop><resourcetype/><x:color>red</x:color></prop>
      <status>HTTP/1.1 200</status></propstat>
  </response>
  <response>
    <href>https://example.com/files/%d0%a4%d0%be%d1%82%d0%be</href>
    <propstat><prop><resourcetype><collection/></resourcetype></prop>
      <status>HTTP/1.1 200</status></propstat>
  </response>
</multistatus>`

test('the folder is found by its href wherever it stands, however it is written', () => {
  expect(parseListing(unprefixedListing, folderUrl)).toEqual({
    quota: null,
    entries: [
      {name: 'notes.txt', kind: 'file', sizeBytes: null, modifiedAt: null},
    ],
  })
})

test('a folder href in NFD (servers on macOS) is still the folder itself', () => {
  // «й» is two code points in NFD.
  const href = encodeURI('/Мой/'.normalize('NFD'))
  const xml = `<multistatus xmlns="DAV:"><response><href>${href}</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`
  expect(parseListing(xml, 'https://example.com/Мой/').entries).toEqual([])
})

test('relative hrefs resolve against the folder', () => {
  const xml = `<multistatus xmlns="DAV:">
    <response><href>./</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
    <response><href>notes.txt</href><propstat><prop><resourcetype/><getcontentlength>5</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat></response>
  </multistatus>`
  expect(parseListing(xml, folderUrl).entries.map(each => each.name)).toEqual([
    'notes.txt',
  ])
})

test('a quota of «unknown» values is no quota; one known part is kept', () => {
  const withQuota = (used: string, free: string) =>
    `<multistatus xmlns="DAV:"><response><href>/files/%D0%A4%D0%BE%D1%82%D0%BE/</href><propstat><prop><resourcetype><collection/></resourcetype><quota-used-bytes>${used}</quota-used-bytes><quota-available-bytes>${free}</quota-available-bytes></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`
  expect(parseListing(withQuota('-1', '-3'), folderUrl).quota).toBeNull()
  expect(
    parseListing(withQuota('100', '9223372036854775807'), folderUrl).quota,
  ).toEqual({usedBytes: 100, freeBytes: null})
})

test('a member the server could not describe is left out', () => {
  const xml = `<multistatus xmlns="DAV:">
    <response><href>/files/%D0%A4%D0%BE%D1%82%D0%BE/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
    <response><href>/files/%D0%A4%D0%BE%D1%82%D0%BE/hidden</href><propstat><prop><resourcetype/></prop><status>HTTP/1.1 403 Forbidden</status></propstat></response>
  </multistatus>`
  expect(parseListing(xml, folderUrl).entries).toEqual([])
})

test('every name is one encoded segment of the URL', () => {
  expect(
    davUrl(
      {baseUrl: 'https://example.com/files/'},
      ['Фото 2026', 'a#b?.txt'],
      'file',
    ),
  ).toBe(
    'https://example.com/files/%D0%A4%D0%BE%D1%82%D0%BE%202026/a%23b%3F.txt',
  )
})

const multistatus = (...statuses: number[]) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${statuses
    .map(
      status =>
        `<d:response><d:href>/files/a/${status}</d:href><d:status>HTTP/1.1 ${status} X</d:status></d:response>`,
    )
    .join('')}</d:multistatus>`

test('a 207 of a folder names the failure that is not a failed dependency', () => {
  expect(() =>
    throwMultistatusFailure('DELETE', multistatus(424, 423)),
  ).toThrow(new DavStatusError('DELETE', 423))
  expect(() => throwMultistatusFailure('MOVE', multistatus(424))).toThrow(
    new DavStatusError('MOVE', 424),
  )
  expect(() =>
    throwMultistatusFailure('DELETE', multistatus(204, 204)),
  ).not.toThrow()
})

const connection = {
  baseUrl: 'https://example.com/files/',
  login: 'anna',
  password: 'секрет',
}

function serverAnswering(response: () => Response) {
  const fetch = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(response()),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

test('a PROPFIND answered with anything but 207 is not a WebDAV folder', async () => {
  serverAnswering(() => new Response('<html></html>', {status: 200}))
  await expect(listFolder(connection, [])).rejects.toEqual(
    new DavStatusError('PROPFIND', 200),
  )
})

test('no answer at all is unreachable, not a fault', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  await expect(listFolder(connection, [])).rejects.toBeInstanceOf(
    DavUnreachable,
  )
})

test('a DELETE of a folder with a locked member is refused as locked', async () => {
  serverAnswering(() => new Response(multistatus(423, 424), {status: 207}))
  await expect(deleteItem(connection, ['a'], 'folder')).rejects.toEqual(
    new DavStatusError('DELETE', 423),
  )
})

test('MOVE names an absolute destination and never overwrites', async () => {
  const fetch = serverAnswering(() => new Response(null, {status: 201}))
  await moveItem(connection, ['a.txt'], ['Папка', 'b.txt'], 'file')
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe('https://example.com/files/a.txt')
  expect(init.headers).toMatchObject({
    destination:
      'https://example.com/files/%D0%9F%D0%B0%D0%BF%D0%BA%D0%B0/b.txt',
    overwrite: 'F',
  })
})

test('a download whose connection breaks mid-way is unreachable', async () => {
  serverAnswering(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]))
          },
          pull(controller) {
            controller.error(new TypeError('network error'))
          },
        }),
        {status: 200},
      ),
  )
  const body = await downloadFile(connection, ['a.bin'])
  const reader = body.getReader()
  expect((await reader.read()).value).toEqual(new Uint8Array([1, 2, 3]))
  await expect(reader.read()).rejects.toBeInstanceOf(DavUnreachable)
})

/**
 * A server with nginx's rules for folders (and Apache's redirect of a folder
 * without its slash): a folder URL must end with `/`, a file URL must not.
 * MKCOL or DELETE without the slash → 409, MOVE of a folder without it → 400,
 * slashes of source and `Destination` that differ → 409, PROPFIND → 301.
 */
function serverStrictAboutSlashes() {
  const folders = new Set(['', 'Фото'])
  const files = new Set(['Фото/a.txt'])
  const pathOf = (url: string) =>
    decodeURIComponent(new URL(url).pathname.slice('/files/'.length))
  const answer = (status: number, body: string | null = null) =>
    Promise.resolve(new Response(body, {status}))
  const hrefOf = (path: string) =>
    `/files/${path.split('/').map(encodeURIComponent).join('/')}${folders.has(path) && path ? '/' : ''}`
  const response = (path: string) =>
    `<d:response><d:href>${hrefOf(path)}</d:href><d:propstat><d:prop>${folders.has(path) ? '<d:resourcetype><d:collection/></d:resourcetype>' : '<d:resourcetype/>'}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    const raw = pathOf(url)
    const slash = raw === '' || raw.endsWith('/')
    const path = raw.replace(/\/$/, '')
    const isFolder = folders.has(path)
    if (method === 'PROPFIND') {
      if (!slash) return answer(301)
      const members = [...folders, ...files].filter(
        each =>
          each !== '' &&
          each.slice(0, each.lastIndexOf('/') + 1) === (path ? `${path}/` : ''),
      )
      return answer(
        207,
        `<d:multistatus xmlns:d="DAV:">${[path, ...members].map(response).join('')}</d:multistatus>`,
      )
    }
    if (method === 'MKCOL') {
      if (!slash) return answer(409)
      folders.add(path)
      return answer(201)
    }
    if (method === 'DELETE') {
      if (isFolder !== slash) return answer(409)
      folders.delete(path)
      files.delete(path)
      return answer(204)
    }
    if (method === 'MOVE') {
      const destination = pathOf(new Headers(init.headers).get('destination')!)
      if (slash !== destination.endsWith('/')) return answer(409)
      if (isFolder && !slash) return answer(400)
      const kind = isFolder ? folders : files
      kind.delete(path)
      kind.add(destination.replace(/\/$/, ''))
      return answer(201)
    }
    return answer(405)
  })
  return {folders, files}
}

test('folders are addressed with their slash, files without', async () => {
  const server = serverStrictAboutSlashes()
  await createFolder(connection, ['Фото', 'Лето'])
  const {entries} = await listFolder(connection, ['Фото'])
  expect(entries.map(entry => entry.name)).toEqual(['Лето', 'a.txt'])
  await moveItem(connection, ['Фото', 'Лето'], ['Фото', 'Осень'], 'folder')
  await moveItem(connection, ['Фото', 'a.txt'], ['Фото', 'b.txt'], 'file')
  await deleteItem(connection, ['Фото', 'Осень'], 'folder')
  await deleteItem(connection, ['Фото', 'b.txt'], 'file')
  expect([...server.folders]).toEqual(['', 'Фото'])
  expect([...server.files]).toEqual([])
  expect(davUrl(connection, [], 'folder')).toBe(connection.baseUrl)
})

const listingWith = (...hrefs: string[]) =>
  `<multistatus xmlns="DAV:"><response><href>/files/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>${hrefs
    .map(
      href =>
        `<response><href>${href}</href><propstat><prop><resourcetype/></prop><status>HTTP/1.1 200 OK</status></propstat></response>`,
    )
    .join('')}</multistatus>`

test('a name that decodes to a separator is no member; an unescaped % stands for itself', () => {
  const {entries} = parseListing(
    listingWith(
      '/files/..%2F..%2F.bashrc',
      '/files/a%5Cb.txt',
      '/files/100%.txt',
      '/files/%E2%9C%93.txt',
    ),
    'https://example.com/files/',
  )
  expect(entries.map(entry => entry.name)).toEqual(['100%.txt', '✓.txt'])
  expect(davUrl(connection, ['100%.txt'], 'file')).toBe(
    'https://example.com/files/100%25.txt',
  )
})

test('a 207 that is no multistatus is no folder, never an empty one', async () => {
  for (const body of [
    '<html><body>Sign in</body></html>',
    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/files/x</d:href>',
    '',
  ]) {
    serverAnswering(() => new Response(body, {status: 207}))
    await expect(listFolder(connection, [])).rejects.toEqual(
      new DavMalformedAnswer('PROPFIND'),
    )
  }
  serverAnswering(() => new Response('<html></html>', {status: 207}))
  await expect(deleteItem(connection, ['a'], 'folder')).rejects.toEqual(
    new DavMalformedAnswer('DELETE'),
  )
})

test('a listing whose connection breaks in the body is unreachable', async () => {
  serverAnswering(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('<d:multistatus'))
          },
          pull(controller) {
            controller.error(new TypeError('network error'))
          },
        }),
        {status: 207},
      ),
  )
  await expect(listFolder(connection, [])).rejects.toBeInstanceOf(
    DavUnreachable,
  )
})

test('a short request that gets no whole answer in time ends as no answer', async () => {
  vi.useFakeTimers()
  // Headers never come.
  vi.stubGlobal(
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) =>
        init.signal!.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted', 'AbortError')),
        ),
      ),
  )
  const silent = expect(createFolder(connection, ['a'])).rejects.toEqual(
    new DavNoAnswer('MKCOL'),
  )
  await vi.advanceTimersByTimeAsync(SHORT_REQUEST_MS)
  await silent

  // Headers come, the body stops halfway.
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('<d:multistatus'))
            init.signal!.addEventListener('abort', () =>
              controller.error(init.signal!.reason),
            )
          },
        }),
        {status: 207},
      ),
    ),
  )
  const stalled = expect(listFolder(connection, [])).rejects.toEqual(
    new DavNoAnswer('PROPFIND'),
  )
  await vi.advanceTimersByTimeAsync(SHORT_REQUEST_MS)
  await stalled
})
