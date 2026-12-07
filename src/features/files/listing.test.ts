import {QueryClient} from '@tanstack/react-query'
import {afterEach, expect, test, vi} from 'vitest'

import {folderTreeQuery, TREE_LISTINGS_AT_ONCE} from './listing'

const connection = {
  baseUrl: 'https://example.com/files/',
  login: 'anna',
  password: 'secret',
}

afterEach(() => vi.unstubAllGlobals())

const folderResponse = (path: string) =>
  `<d:response><d:href>/files/${path.split('/').map(encodeURIComponent).join('/')}${path ? '/' : ''}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`

test('the folder tree is listed a few folders at a time, parents before children', async () => {
  // 12 folders, each with 2 inside.
  const children = new Map<string, string[]>([['', []]])
  for (let top = 1; top <= 12; top++) {
    const name = `Папка ${String(top).padStart(2, '0')}`
    children.get('')!.push(name)
    children.set(name, [`${name}/a`, `${name}/b`])
    children.set(`${name}/a`, [])
    children.set(`${name}/b`, [])
  }
  let running = 0
  let mostAtOnce = 0
  vi.stubGlobal('fetch', async (url: string) => {
    running++
    mostAtOnce = Math.max(mostAtOnce, running)
    await new Promise(resolve => setTimeout(resolve, 5))
    running--
    const path = decodeURIComponent(
      new URL(url).pathname.slice('/files/'.length),
    ).replace(/\/$/, '')
    const xml = `<d:multistatus xmlns:d="DAV:">${[path, ...children.get(path)!]
      .map(folderResponse)
      .join('')}</d:multistatus>`
    return new Response(xml, {status: 207})
  })

  const tree = await new QueryClient().fetchQuery(folderTreeQuery(connection))

  expect(tree).toHaveLength(36)
  expect(tree.slice(0, 3).map(node => node.path.join('/'))).toEqual([
    'Папка 01',
    'Папка 01/a',
    'Папка 01/b',
  ])
  expect(mostAtOnce).toBe(TREE_LISTINGS_AT_ONCE)
})
