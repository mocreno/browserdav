import {execFileSync} from 'node:child_process'
import {
  createWriteStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Writable} from 'node:stream'

import {expect, test, vi} from 'vitest'

import {planFolderArchive, writeFolderArchive} from '@/features/archive/archive'
import {deriveMasterKey} from '@/features/encryption/crypto'
import {createNamedFolder, deleteEntry} from '@/features/files/entries'
import {loadFolderListing} from '@/features/files/listing'
import {downloadStoredFile, uploadLocalFile} from '@/features/files/transfer'
import {generateSeedPhrase} from '@/features/key/seed-phrase'
import {connect} from '@/features/session/session'
import {type DavPath} from '@/lib/webdav'

import {scenarioServer} from './scenario-server'

vi.mock(
  'argon2-browser/dist/argon2-bundled.min.js',
  () => import('argon2-browser'),
)

const server = scenarioServer()

/** Every file and folder under `root`, by path in NFC: a folder as `null`. */
function treeOf(root: string): Map<string, Buffer | null> {
  const tree = new Map<string, Buffer | null>()
  const walk = (folder: string, prefix: string) => {
    for (const entry of readdirSync(folder, {withFileTypes: true})) {
      const path = `${prefix}${entry.name.normalize()}`
      const full = join(folder, entry.name)
      if (entry.isDirectory()) {
        tree.set(path, null)
        walk(full, `${path}/`)
      } else tree.set(path, readFileSync(full))
    }
  }
  walk(root, '')
  return tree
}

/**
 * A folder of this key's files, a plain file, another key's file and an
 * empty folder goes up through the app; its archive, built by the app,
 * unpacks with every extractor at hand to the same files, byte for byte.
 */
test('a folder archive unpacks to the files that went up', async () => {
  // Without fetch the Node build of Argon2 reads its WASM from disk.
  vi.stubGlobal('fetch', undefined)
  const key = await deriveMasterKey(
    await generateSeedPhrase([{x: 1, y: 2, t: 3}]),
  )
  vi.unstubAllGlobals()
  const otherKey = await crypto.subtle.generateKey(
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  )
  const dav = await connect({
    address: server.url,
    login: server.login,
    password: server.password,
  })
  const outDir =
    process.env.SCENARIO_ARCHIVE_DIR ??
    join(tmpdir(), `archive-scenario-${Date.now()}`)
  mkdirSync(outDir, {recursive: true})

  const name = `Архив ${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}`
  const random = (bytes: number) => {
    const content = new Uint8Array(bytes)
    for (let at = 0; at < bytes; at += 65_536)
      crypto.getRandomValues(content.subarray(at, Math.min(at + 65_536, bytes)))
    return content
  }
  /** What the archive must hold, under the archive's top folder. */
  const expected = new Map<string, Buffer | null>([[name, null]])
  const put = async (
    folder: string[],
    fileName: string,
    content: Uint8Array<ArrayBuffer>,
    as = fileName,
  ) => {
    await uploadLocalFile({
      connection: dav,
      key,
      folder: [name, ...folder] as DavPath,
      file: new File([content], fileName),
      freeBytes: null,
    })
    expected.set([name, ...folder, as].join('/'), Buffer.from(content))
  }
  const mkdir = async (...path: string[]) => {
    await createNamedFolder(dav, [name, ...path.slice(0, -1)], path.at(-1)!)
    expected.set([name, ...path].join('/'), null)
  }

  await createNamedFolder(dav, [], name)
  try {
    await mkdir('Документы')
    await mkdir('Документы', 'Счета 2026 #3')
    await mkdir('Пустая папка')
    await mkdir('Видео')
    await put(
      ['Документы'],
      'План.txt',
      new TextEncoder().encode('Встреча в среду в 10:00.'),
    )
    await put(
      ['Документы', 'Счета 2026 #3'],
      'счёт #1 от 05.12.pdf',
      new TextEncoder().encode('%PDF-1.7 счёт'),
    )
    await put([], 'пустой файл.txt', new Uint8Array())
    await put(['Видео'], 'запись.bin', random(5 * 1024 * 1024 + 4321))
    // Two files of one name: the second gets a number in the archive.
    await put([], 'Заметка.txt', new TextEncoder().encode('первая'))
    await put(
      [],
      'Заметка.txt',
      new TextEncoder().encode('вторая'),
      'Заметка (2).txt',
    )
    // A file sent without a key and another key's file both come as they are on the server.
    const plain = new TextEncoder().encode('обычный файл')
    await uploadLocalFile({
      connection: dav,
      key: null,
      folder: [name],
      file: new File([plain], 'Обычный #2.txt'),
      freeBytes: null,
    })
    expected.set(`${name}/Обычный #2.txt`, Buffer.from(plain))
    await uploadLocalFile({
      connection: dav,
      key: otherKey,
      folder: [name, 'Документы'],
      file: new File(['чужое'], 'чужой.txt'),
      freeBytes: null,
    })
    const leftEncrypted = (
      await loadFolderListing(dav, key, [name, 'Документы'])
    ).files.find(each => each.state === 'encrypted')!
    expected.set(
      `${name}/Документы/${leftEncrypted.name}`,
      Buffer.from(
        await (
          await downloadStoredFile({
            connection: dav,
            key,
            folder: [name, 'Документы'],
            file: leftEncrypted,
          })
        ).arrayBuffer(),
      ),
    )

    let started = performance.now()
    const plan = await planFolderArchive({
      connection: dav,
      key,
      folder: [name],
      name,
      modifiedAt: null,
    })
    expect(plan.fileName).toBe(`${name}.zip`)
    const archivePath = join(outDir, plan.fileName)
    let lastProgress = 0
    await writeFolderArchive({
      connection: dav,
      plan,
      destination: Writable.toWeb(
        createWriteStream(archivePath),
      ) as WritableStream<Uint8Array<ArrayBuffer>>,
      onProgress: ({receivedBytes}) => (lastProgress = receivedBytes),
    })
    expect(lastProgress).toBe(plan.totalBytes)
    console.log(
      `Archive ${archivePath}: ${plan.files.length} files, ${plan.totalBytes} B on the server, ${((performance.now() - started) / 1000).toFixed(1)} s`,
    )

    // The files of one name: which one got the number follows the listing.
    const notes = [
      expected.get(`${name}/Заметка.txt`)!,
      expected.get(`${name}/Заметка (2).txt`)!,
    ]
    const sameNotes = (tree: Map<string, Buffer | null>) => {
      const got = [
        tree.get(`${name}/Заметка.txt`),
        tree.get(`${name}/Заметка (2).txt`),
      ]
        .map(String)
        .sort()
      expect(got).toEqual(notes.map(String).sort())
      tree.set(`${name}/Заметка.txt`, notes[0]!)
      tree.set(`${name}/Заметка (2).txt`, notes[1]!)
      return tree
    }

    const extractors: [string, string, string[]][] = [
      ['unzip', 'unzip', ['-q', archivePath, '-d']],
      ['python zipfile', 'python3', ['-I', '-m', 'zipfile', '-e', archivePath]],
      ...(process.platform === 'darwin'
        ? [
            ['ditto', 'ditto', ['-x', '-k', archivePath]] as [
              string,
              string,
              string[],
            ],
          ]
        : []),
    ]
    execFileSync('unzip', ['-tq', archivePath])
    execFileSync('python3', ['-I', '-m', 'zipfile', '-t', archivePath])
    for (const [label, command, args] of extractors) {
      const into = join(outDir, label.replace(/\W/g, '-'))
      // A folder left by an earlier run would make unzip ask about each file.
      rmSync(into, {recursive: true, force: true})
      started = performance.now()
      execFileSync(command, [...args, into], {
        stdio: ['ignore', 'inherit', 'inherit'],
      })
      expect(sameNotes(treeOf(into)), label).toEqual(expected)
      console.log(`${label}: ${expected.size} entries match`)
    }
  } finally {
    if (!process.env.SCENARIO_KEEP)
      await deleteEntry(dav, [], {kind: 'folder', name, modifiedAt: null})
  }
})
