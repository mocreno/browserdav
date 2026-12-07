// @vitest-environment node
import {expect, test} from 'vitest'

import {readZip} from '@/test/read-zip'

import {zipArchive, type ZipEntry} from './zip'

const BLOCK = 65_535

async function archiveOf(entries: ZipEntry[]): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  for await (const chunk of zipArchive(entries)) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** Bytes as the network delivers them: in slices unrelated to deflate blocks. */
async function* delivered(bytes: Uint8Array, slice = 7_001) {
  for (let at = 0; at < bytes.length; at += slice)
    yield await Promise.resolve(bytes.slice(at, at + slice))
}

const patterned = (length: number) =>
  Uint8Array.from({length}, (_, index) => (index * 31) % 251)

const moment = new Date(2026, 11, 6, 14, 30, 59)

const file = (
  path: string[],
  content: Uint8Array,
  maxBytes: number | null = content.length,
): ZipEntry => ({
  kind: 'file',
  path,
  modifiedAt: moment,
  maxBytes,
  content: () => delivered(content),
})

const folder = (path: string[]): ZipEntry => ({
  kind: 'folder',
  path,
  modifiedAt: moment,
})

test('folders and files come out as they went in, with UTF-8 names and no ZIP64', async () => {
  const report = patterned(3 * BLOCK + 17)
  // Exactly the blocks of one output chunk: the final block is an empty one.
  const exact = patterned(16 * BLOCK)
  const {entries, zip64End} = readZip(
    await archiveOf([
      folder(['Фото']),
      folder(['Фото', 'Пустая папка']),
      file(['Фото', 'Отчёт за 2026 #1.txt'], report),
      file(['Фото', 'пустой.txt'], new Uint8Array()),
      file(['Фото', 'ровно.bin'], exact),
    ]),
  )

  expect(zip64End).toBe(false)
  expect(entries.map(entry => entry.name)).toEqual([
    'Фото/',
    'Фото/Пустая папка/',
    'Фото/Отчёт за 2026 #1.txt',
    'Фото/пустой.txt',
    'Фото/ровно.bin',
  ])
  for (const entry of entries) {
    expect(entry.flags & 0x0800).toBe(0x0800)
    expect(entry.zip64 || entry.localZip64).toBe(false)
    expect(entry.versionNeeded).toBe(20)
  }
  const [top, empty, ...files] = entries
  for (const each of [top!, empty!]) {
    expect(each.method).toBe(0)
    expect(each.flags & 0x08).toBe(0)
    expect(each.externalAttributes >>> 16).toBe(0o040755)
    expect(each.content).toHaveLength(0)
  }
  for (const each of files) {
    expect(each.method).toBe(8)
    expect(each.flags & 0x08).toBe(0x08)
    expect(each.externalAttributes >>> 16).toBe(0o100644)
  }
  expect(files.map(each => each.content)).toEqual([
    Buffer.from(report),
    Buffer.alloc(0),
    Buffer.from(exact),
  ])
})

test('an entry that may reach 4 GiB or of unknown size has ZIP64 sizes; others do not', async () => {
  const content = patterned(70_000)
  const {entries, zip64End} = readZip(
    await archiveOf([
      file(['неизвестно.bin'], content, null),
      file(['огромный.bin'], content, 5 * 1024 ** 3),
      file(['известно.bin'], content),
    ]),
  )

  expect(zip64End).toBe(false)
  expect(
    entries.map(({name, zip64, localZip64, versionNeeded, content}) => ({
      name,
      zip64,
      localZip64,
      versionNeeded,
      content,
    })),
  ).toEqual([
    {
      name: 'неизвестно.bin',
      zip64: true,
      localZip64: true,
      versionNeeded: 45,
      content: Buffer.from(content),
    },
    {
      name: 'огромный.bin',
      zip64: true,
      localZip64: true,
      versionNeeded: 45,
      content: Buffer.from(content),
    },
    {
      name: 'известно.bin',
      zip64: false,
      localZip64: false,
      versionNeeded: 20,
      content: Buffer.from(content),
    },
  ])
})

test('times are MS-DOS local time in 2-second steps, never before 1980', async () => {
  const {entries} = readZip(
    await archiveOf([
      folder(['сейчас']),
      {kind: 'folder', path: ['давно'], modifiedAt: new Date(0)},
    ]),
  )
  expect(entries.map(({time, date}) => ({time, date}))).toEqual([
    {time: (14 << 11) | (30 << 5) | 29, date: (46 << 9) | (12 << 5) | 6},
    {time: 0, date: (0 << 9) | (1 << 5) | 1},
  ])
})

test('a file is read only when its turn comes and stops being read when the archive does', async () => {
  const opened: string[] = []
  const closed: string[] = []
  const tracked = (name: string): ZipEntry => ({
    kind: 'file',
    path: [name],
    modifiedAt: moment,
    maxBytes: null,
    content: async function* () {
      opened.push(name)
      try {
        yield* delivered(patterned(3 * BLOCK * 16))
      } finally {
        closed.push(name)
      }
    },
  })

  const archive = zipArchive([tracked('первый'), tracked('второй')])
  // The local header, then the first chunk of data.
  await archive.next()
  expect(opened).toEqual([])
  await archive.next()
  expect(opened).toEqual(['первый'])
  await archive.return(undefined)

  expect(closed).toEqual(['первый'])
  expect(opened).toEqual(['первый'])
})
