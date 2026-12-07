import {describe, expect, it} from 'vitest'

import {appFilesOf, appRequestOf, fillBuildCache} from './app-request'

const underPath = appFilesOf('https://files.example/app/sw.js', [
  'index.html',
  'assets/index-abc123.js',
  'assets/index-def456.css',
  'icon-192.png',
  'manifest.webmanifest',
])

const request = (
  url: string,
  {method = 'GET', headers = {}}: {method?: string; headers?: HeadersInit} = {},
) => ({method, url, headers: new Headers(headers)})

describe('appRequestOf', () => {
  it('answers the shell, with or without index.html and a query', () => {
    const shell = {
      kind: 'shell',
      cacheKey: 'https://files.example/app/index.html',
    }
    expect(
      appRequestOf(request('https://files.example/app/'), underPath),
    ).toEqual(shell)
    expect(
      appRequestOf(
        request('https://files.example/app/index.html?from=bookmark#/'),
        underPath,
      ),
    ).toEqual(shell)
  })

  it('answers the build’s own files from their cache entry', () => {
    expect(
      appRequestOf(
        request('https://files.example/app/assets/index-abc123.js'),
        underPath,
      ),
    ).toEqual({
      kind: 'file',
      cacheKey: 'https://files.example/app/assets/index-abc123.js',
    })
    expect(
      appRequestOf(
        request('https://files.example/app/icon-192.png'),
        underPath,
      ),
    ).toEqual({
      kind: 'file',
      cacheKey: 'https://files.example/app/icon-192.png',
    })
  })

  it('leaves a request with Authorization alone, even for an own file', () => {
    expect(
      appRequestOf(
        request('https://files.example/app/assets/index-abc123.js', {
          headers: {Authorization: 'Basic YW5uYTpzZWNyZXQ='},
        }),
        underPath,
      ),
    ).toBeNull()
  })

  it('leaves every method but GET alone', () => {
    for (const method of ['PROPFIND', 'PUT', 'MKCOL', 'MOVE', 'DELETE', 'HEAD'])
      expect(
        appRequestOf(
          request('https://files.example/app/index.html', {method}),
          underPath,
        ),
      ).toBeNull()
  })

  it('leaves other origins alone, even on the same path', () => {
    expect(
      appRequestOf(
        request('https://other.example/app/assets/index-abc123.js'),
        underPath,
      ),
    ).toBeNull()
    expect(
      appRequestOf(request('http://files.example/app/'), underPath),
    ).toBeNull()
  })

  it('leaves WebDAV and anything else on the same origin alone', () => {
    for (const url of [
      'https://files.example/files/',
      'https://files.example/files/Документы/отчёт.encrypted',
      // Under the app's folder, but not an output of this build.
      'https://files.example/app/notes.txt',
      'https://files.example/app/assets/index-old999.js',
      'https://files.example/',
    ])
      expect(appRequestOf(request(url), underPath)).toBeNull()
  })

  it('takes only the root and index.html for the shell at the site root', () => {
    const atRoot = appFilesOf('https://files.example/sw.js', [
      'index.html',
      'assets/index-abc123.js',
    ])
    expect(
      appRequestOf(request('https://files.example/?folder=a'), atRoot),
    ).toEqual({kind: 'shell', cacheKey: 'https://files.example/index.html'})
    expect(
      appRequestOf(request('https://files.example/files/'), atRoot),
    ).toBeNull()
    expect(
      appRequestOf(request('https://files.example/encryption'), atRoot),
    ).toBeNull()
  })
})

describe('fillBuildCache', () => {
  const files = [
    'https://example.com/app/index.html',
    'https://example.com/app/a.js',
  ]

  it('a redirected answer is stored as a plain one, so a page may be served from it', async () => {
    const stored = new Map<string, Response>()
    const cache = {
      put: (url: string, response: Response) => {
        stored.set(url, response)
        return Promise.resolve()
      },
    }
    // A host that sends `index.html` on to the folder.
    const fetchFile = (request: Request) => {
      const response = new Response(`body of ${request.url}`, {
        headers: {'content-type': 'text/html'},
      })
      if (request.url.endsWith('index.html'))
        Object.defineProperty(response, 'redirected', {value: true})
      expect(request.cache).toBe('reload')
      return Promise.resolve(response)
    }

    await fillBuildCache(cache, files, fetchFile)

    const shell = stored.get(files[0]!)!
    expect(shell.redirected).toBe(false)
    expect(await shell.text()).toBe(`body of ${files[0]}`)
    expect(shell.headers.get('content-type')).toBe('text/html')
    expect(stored.get(files[1]!)!.redirected).toBe(false)
  })

  it('a file that does not answer 2xx fails the install', async () => {
    await expect(
      fillBuildCache({put: () => Promise.resolve()}, files, () =>
        Promise.resolve(new Response(null, {status: 404})),
      ),
    ).rejects.toThrow(/answered 404/)
  })
})
