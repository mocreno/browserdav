// Archives of the ZIP writer opened by the extractors people have:
//
//   node scripts/zip-extractors.ts <folder> [--big]
//
// Writes `small.zip` (and with --big `big.zip`, above 4 GiB with an entry
// above 4 GiB) into <folder>, tests each with `unzip -t` and Python's
// zipfile, unpacks it with `ditto -x -k` on macOS (Archive Utility's
// engine) and with Python, and compares every file with what went in. The
// content is generated, so nothing but the writer is checked.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {createReadStream, createWriteStream, mkdirSync, rmSync} from 'node:fs'
import {join} from 'node:path'

import {zipArchive, type ZipEntry} from '../src/lib/zip.ts'

const [folder, flag] = process.argv.slice(2)
if (!folder)
  throw new Error('Usage: node scripts/zip-extractors.ts <folder> [--big]')
mkdirSync(folder, {recursive: true})

const MiB = 1024 * 1024
const moment = new Date(2026, 11, 6, 12, 0, 0)

/** `bytes` of generated content in 1 MiB chunks, its SHA-256 recorded once read. */
function generated(bytes: number, hashes: Map<string, string>, path: string) {
  const block = new Uint8Array(MiB)
  crypto.getRandomValues(block.subarray(0, 65_536))
  for (let at = 65_536; at < MiB; at += 65_536) block.copyWithin(at, 0, 65_536)
  return async function* () {
    const hash = createHash('sha256')
    for (let at = 0, index = 0; at < bytes; at += MiB, index++) {
      new DataView(block.buffer).setUint32(0, index)
      const chunk = block.subarray(0, Math.min(MiB, bytes - at))
      hash.update(chunk)
      yield await Promise.resolve(chunk)
    }
    hashes.set(path, hash.digest('hex'))
  }
}

function plan(
  sizes: {name: string; bytes: number; maxBytes?: number | null}[],
  hashes: Map<string, string>,
): ZipEntry[] {
  return [
    {kind: 'folder', path: ['Архив'], modifiedAt: moment},
    {kind: 'folder', path: ['Архив', 'Пустая папка'], modifiedAt: moment},
    ...sizes.map(({name, bytes, maxBytes = bytes}): ZipEntry => ({
      kind: 'file',
      path: ['Архив', name],
      modifiedAt: moment,
      maxBytes,
      content: generated(bytes, hashes, `Архив/${name}`),
    })),
  ]
}

async function write(path: string, entries: ZipEntry[]) {
  const out = createWriteStream(path)
  for await (const chunk of zipArchive(entries))
    if (!out.write(chunk)) await once(out, 'drain')
  out.end()
  await once(out, 'finish')
}

async function sha256(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function check(name: string, sizes: Parameters<typeof plan>[0]) {
  const hashes = new Map<string, string>()
  const archive = join(folder!, `${name}.zip`)
  let started = performance.now()
  await write(archive, plan(sizes, hashes))
  const seconds = () => ((performance.now() - started) / 1000).toFixed(1)
  console.log(`${archive}: written in ${seconds()} s`)

  const run = (label: string, command: string, args: string[]) => {
    started = performance.now()
    execFileSync(command, args, {stdio: ['ignore', 'ignore', 'inherit']})
    console.log(`  ${label}: ok in ${seconds()} s`)
  }
  run('unzip -t', 'unzip', ['-tq', archive])
  run('python zipfile -t', 'python3', ['-I', '-m', 'zipfile', '-t', archive])
  const extractors: [string, string, string[]][] = [
    ['python zipfile -e', 'python3', ['-I', '-m', 'zipfile', '-e', archive]],
    ...(process.platform === 'darwin'
      ? [
          ['ditto -x -k', 'ditto', ['-x', '-k', archive]] as [
            string,
            string,
            string[],
          ],
        ]
      : []),
  ]
  for (const [label, command, args] of extractors) {
    const into = join(folder!, `${name}-${command}`)
    rmSync(into, {recursive: true, force: true})
    run(label, command, [...args, into])
    for (const [path, hash] of hashes)
      if ((await sha256(join(into, path))) !== hash)
        throw new Error(`${label}: ${path} differs`)
    execFileSync('test', ['-d', join(into, 'Архив', 'Пустая папка')])
    console.log(
      `  ${label}: ${hashes.size} files match, the empty folder is there`,
    )
    rmSync(into, {recursive: true})
  }
}

await check('small', [
  {name: 'до.txt', bytes: 1234},
  {name: 'пустой.txt', bytes: 0},
  {name: 'ровно 16 блоков.bin', bytes: 16 * 65_535},
  // Unknown size: ZIP64 sizes on a small entry, which Archive Utility
  // refuses for «stored» data.
  {name: 'размер неизвестен #1.txt', bytes: 3 * MiB + 5, maxBytes: null},
])
if (flag === '--big')
  await check('big', [
    {name: 'до.txt', bytes: 1234},
    {name: 'видео 4,3 ГБ.bin', bytes: Math.round(4.3 * 1024 * MiB)},
    // Past 4 GiB: offsets in ZIP64 fields, the directory in a ZIP64 end record.
    {name: 'после #1.txt', bytes: 4321},
    {name: 'пустой.txt', bytes: 0},
    {name: 'размер неизвестен.txt', bytes: 777, maxBytes: null},
  ])
