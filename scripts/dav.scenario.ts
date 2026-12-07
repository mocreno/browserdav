import {writeFileSync} from 'node:fs'

import {expect, test, vi} from 'vitest'

import {deriveMasterKey} from '@/features/encryption/crypto'
import {ENCRYPTED_NAME_SUFFIX} from '@/features/encryption/file-names'
import {
  createNamedFolder,
  deleteEntry,
  moveEntry,
  NameRejected,
} from '@/features/files/entries'
import {loadFolderListing, type FileEntry} from '@/features/files/listing'
import {downloadStoredFile, uploadLocalFile} from '@/features/files/transfer'
import {generateSeedPhrase} from '@/features/key/seed-phrase'
import {connect, type Connection} from '@/features/session/session'
import {DavStatusError, davUrl, type DavPath} from '@/lib/webdav'

import {scenarioServer} from './scenario-server'

vi.mock(
  'argon2-browser/dist/argon2-bundled.min.js',
  () => import('argon2-browser'),
)

const server = scenarioServer()

/**
 * Every request of the scenario with its answer, for the report: method,
 * path below the server's origin and status. A redirect is noted by where
 * it went, never by its URL (it may be signed).
 */
const requests: string[] = []
const pathOf = (url: string) => decodeURIComponent(new URL(url).pathname)
const realFetch = globalThis.fetch
const loggedFetch = async (input: string, init?: RequestInit) => {
  const response = await realFetch(input, init)
  const redirect = response.redirected
    ? new URL(response.url).origin === new URL(input).origin
      ? ' (redirected on the same origin)'
      : ' (redirected to another origin)'
    : ''
  requests.push(
    `${init?.method ?? 'GET'} ${pathOf(input)} → ${response.status}${redirect}`,
  )
  return response
}
// Without fetch the Node build of Argon2 reads its WASM from disk; the
// requests are logged once the keys are derived.
vi.stubGlobal('fetch', undefined)
const RealXhr = globalThis.XMLHttpRequest
/** Set while an upload is to be cancelled once its PUT is on the way. */
let onPutSent: (() => void) | null = null
class LoggedXhr extends RealXhr {
  #line = ''
  override open(method: string, url: string) {
    this.#line = `${method} ${pathOf(url)}`
    this.addEventListener('loadend', () =>
      requests.push(`${this.#line} → ${this.status || 'cancelled'}`),
    )
    super.open(method, url)
  }
  override send(body?: Document | XMLHttpRequestBodyInit | null) {
    super.send(body)
    onPutSent?.()
  }
}
vi.stubGlobal('XMLHttpRequest', LoggedXhr)

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())
// jsdom and Node have their own Uint8Array: compare the bytes, not the objects.
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  Buffer.from(a).equals(Buffer.from(b))
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')

const fileNamed = async (
  connection: Connection,
  key: CryptoKey,
  folder: DavPath,
  name: string,
): Promise<FileEntry> => {
  const view = await loadFolderListing(connection, key, folder)
  const file = view.files.find(each => each.name === name)
  if (!file) throw new Error(`No «${name}» in ${folder.join('/')}`)
  return file
}

const downloadedBytes = async (
  connection: Connection,
  key: CryptoKey,
  folder: DavPath,
  file: FileEntry,
) => bytesOf(await downloadStoredFile({connection, key, folder, file}))

test('the client works with a WebDAV server, end to end', async () => {
  const phrase = await generateSeedPhrase([{x: 1, y: 2, t: 3}])
  const key = await deriveMasterKey(phrase)
  const otherKey = await deriveMasterKey(await generateSeedPhrase([]))
  vi.stubGlobal('fetch', loggedFetch)
  const notes: string[] = []

  // A wrong password is a 401 on the first PROPFIND; the right one lists.
  await expect(
    connect({address: server.url, login: server.login, password: 'wrong'}),
  ).rejects.toEqual(new DavStatusError('PROPFIND', 401))
  const dav = await connect({
    address: server.url,
    login: server.login,
    password: server.password,
  })

  const folder = [`Сценарий ${new Date().toISOString().slice(0, 19)}`]
  await createNamedFolder(dav, [], folder[0]!)
  try {
    await createNamedFolder(dav, folder, 'Вложенная')
    // RFC 4918 wants 405 for a taken name; some servers take it as done.
    const repeated = await createNamedFolder(dav, folder, 'Вложенная').then(
      () => null,
      (error: unknown) => error,
    )
    if (repeated === null) notes.push('MKCOL of a taken name: accepted')
    else expect(repeated).toEqual(new DavStatusError('MKCOL', 405))

    const {quota} = await loadFolderListing(dav, key, folder)
    notes.push(
      quota
        ? `Quota: used ${quota.usedBytes ?? '—'}, free ${quota.freeBytes ?? '—'}`
        : 'Quota: not reported',
    )

    // A small file: content, name and type survive; the server holds ciphertext.
    const note = new TextEncoder().encode('Код от домофона — 1234.')
    await uploadLocalFile({
      connection: dav,
      key,
      folder,
      file: new File([note], 'Заметка «важное» #1?.txt', {type: 'text/plain'}),
      freeBytes: quota?.freeBytes ?? null,
    })
    let stored = await fileNamed(dav, key, folder, 'Заметка «важное» #1?.txt')
    expect(stored.state).toBe('decrypted')
    expect(stored.storedName.endsWith(ENCRYPTED_NAME_SUFFIX)).toBe(true)
    const downloaded = await downloadStoredFile({
      connection: dav,
      key,
      folder,
      file: stored,
    })
    expect(sameBytes(await bytesOf(downloaded), note)).toBe(true)
    expect(downloaded.type).toBe('text/plain')

    // Another key, and no key at all, see an encrypted file under its name on the server.
    for (const viewKey of [otherKey, null]) {
      const view = await loadFolderListing(dav, viewKey, folder)
      expect(view.files).toMatchObject([
        {state: 'encrypted', name: stored.storedName},
      ])
    }

    // A file sent without a key shows and downloads as it is.
    const plain = new TextEncoder().encode('открытый файл')
    await uploadLocalFile({
      connection: dav,
      key: null,
      folder,
      file: new File([plain], 'Открытый #2.txt'),
      freeBytes: null,
    })
    const plainFile = await fileNamed(dav, key, folder, 'Открытый #2.txt')
    expect(plainFile.state).toBe('plain')
    expect(
      sameBytes(await downloadedBytes(dav, key, folder, plainFile), plain),
    ).toBe(true)

    // Rename: a fresh encrypted name; a name of this key already taken is refused.
    await moveEntry({
      connection: dav,
      key,
      from: folder,
      item: stored,
      to: folder,
      name: 'Заметка.txt',
    })
    stored = await fileNamed(dav, key, folder, 'Заметка.txt')
    await uploadLocalFile({
      connection: dav,
      key,
      folder,
      file: new File(['второй'], 'Второй.txt'),
      freeBytes: null,
    })
    const second = await fileNamed(dav, key, folder, 'Второй.txt')
    await expect(
      moveEntry({
        connection: dav,
        key,
        from: folder,
        item: second,
        to: folder,
        name: 'Заметка.txt',
      }),
    ).rejects.toBeInstanceOf(NameRejected)
    await expect(
      moveEntry({
        connection: dav,
        key,
        from: folder,
        item: plainFile,
        to: folder,
        name: 'Вложенная',
      }),
    ).rejects.toEqual(new DavStatusError('MOVE', 412))

    // Move into the subfolder and still decrypt there.
    const sub = [...folder, 'Вложенная']
    await moveEntry({
      connection: dav,
      key,
      from: folder,
      item: stored,
      to: sub,
      name: 'Заметка.txt',
    })
    stored = await fileNamed(dav, key, sub, 'Заметка.txt')
    expect(sameBytes(await downloadedBytes(dav, key, sub, stored), note)).toBe(
      true,
    )

    // A file locked by another program: DELETE answers 423. Locks are
    // optional (class 2), so a server without them skips this.
    const lockUrl = davUrl(dav, [...sub, stored.storedName], 'file')
    const basic = `Basic ${btoa(`${dav.login}:${dav.password}`)}`
    const lock = await fetch(lockUrl, {
      method: 'LOCK',
      headers: {
        authorization: basic,
        'content-type': 'application/xml',
        timeout: 'Second-60',
      },
      body: '<?xml version="1.0"?><d:lockinfo xmlns:d="DAV:"><d:lockscope><d:exclusive/></d:lockscope><d:locktype><d:write/></d:locktype></d:lockinfo>',
    })
    const lockToken = lock.headers.get('lock-token')
    if (lock.ok && lockToken) {
      await expect(deleteEntry(dav, sub, stored)).rejects.toEqual(
        new DavStatusError('DELETE', 423),
      )
      await fetch(lockUrl, {
        method: 'UNLOCK',
        headers: {authorization: basic, 'lock-token': lockToken},
      })
    } else notes.push(`Locks: LOCK answered ${lock.status}, 423 not checked`)

    // Tens of megabytes: one PUT of the whole ciphertext, decrypted as it downloads.
    const bigBytes = Number(process.env.SCENARIO_BIG_MB ?? 40) * 1024 * 1024
    const big = new Uint8Array(bigBytes)
    for (let offset = 0; offset < bigBytes; offset += 65_536)
      crypto.getRandomValues(
        big.subarray(offset, Math.min(offset + 65_536, bigBytes)),
      )
    const progress: number[] = []
    let started = performance.now()
    await uploadLocalFile({
      connection: dav,
      key,
      folder: sub,
      file: new File([big], 'Большой.bin', {type: 'application/octet-stream'}),
      freeBytes:
        (await loadFolderListing(dav, key, sub)).quota?.freeBytes ?? null,
      onProgress: (fraction, stage) => {
        if (stage === 'uploading') progress.push(fraction)
      },
    })
    const uploadSeconds = (performance.now() - started) / 1000
    const bigFile = await fileNamed(dav, key, sub, 'Большой.bin')
    started = performance.now()
    const bigBack = await downloadedBytes(dav, key, sub, bigFile)
    const downloadSeconds = (performance.now() - started) / 1000
    expect(await sha256(bigBack)).toBe(await sha256(big))
    expect(progress.at(-1)).toBe(1)
    notes.push(
      `Big file: ${bigBytes} B, ${bigFile.sizeBytes ?? '?'} B on the server, upload ${uploadSeconds.toFixed(1)} s, download with decryption ${downloadSeconds.toFixed(1)} s`,
    )

    // A cancelled upload leaves nothing in the list: whatever the server
    // kept of the PUT is deleted under its name.
    const cancel = new AbortController()
    onPutSent = () => setTimeout(() => cancel.abort(), 50)
    await expect(
      uploadLocalFile({
        connection: dav,
        key,
        folder: sub,
        file: new File([big], 'Отменённый.bin'),
        freeBytes: null,
        signal: cancel.signal,
      }),
    ).rejects.toMatchObject({name: 'AbortError'})
    onPutSent = null
    const afterCancel = await loadFolderListing(dav, key, sub)
    expect(afterCancel.files.map(each => each.name).sort()).toEqual([
      'Большой.bin',
      'Заметка.txt',
    ])
    notes.push(
      `Cancelled upload: ${requests.findLast(each => each.startsWith('PUT'))}, then ${requests.findLast(each => each.startsWith('DELETE'))}`,
    )

    // A folder renamed and deleted: both by its URL with the slash.
    await createNamedFolder(dav, folder, 'Старое имя')
    await moveEntry({
      connection: dav,
      key,
      from: folder,
      item: {kind: 'folder', name: 'Старое имя', modifiedAt: null},
      to: folder,
      name: 'Новое имя',
    })
    let names = (await loadFolderListing(dav, key, folder)).folders.map(
      each => each.name,
    )
    expect(names).toContain('Новое имя')
    expect(names).not.toContain('Старое имя')
    await deleteEntry(dav, folder, {
      kind: 'folder',
      name: 'Новое имя',
      modifiedAt: null,
    })
    names = (await loadFolderListing(dav, key, folder)).folders.map(
      each => each.name,
    )
    expect(names).toEqual(['Вложенная'])
  } finally {
    if (!process.env.SCENARIO_KEEP) {
      await deleteEntry(dav, [], {
        kind: 'folder',
        name: folder[0]!,
        modifiedAt: null,
      })
      const root = await loadFolderListing(dav, key, [])
      expect(root.folders.map(each => each.name)).not.toContain(folder[0])
    }
    writeFileSync(
      process.env.SCENARIO_REPORT ?? 'scenario-report.txt',
      [...notes, '', ...requests].join('\n'),
    )
  }
})
