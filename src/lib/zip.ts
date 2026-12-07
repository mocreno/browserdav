/**
 * A ZIP archive written as its content arrives (APPNOTE 6.3.10): only the
 * entry being written and one directory record per entry are held.
 *
 * - File data is deflated at level 0: «stored» deflate blocks of up to
 *   65 535 bytes. Archive Utility on macOS refuses «stored» entries that
 *   carry ZIP64 fields, and streaming readers take a data descriptor only
 *   after deflated data.
 * - The CRC and the sizes follow the data in a data descriptor (flag bit 3).
 * - Names are UTF-8 (flag bit 11); times are MS-DOS local time.
 * - ZIP64 fields appear only where a value may not fit 32 bits: the sizes of
 *   an entry that may reach 4 GiB (decided before its data, from
 *   `maxBytes`), the offset of an entry that starts past 4 GiB, the end
 *   record of a directory past 4 GiB or of 65 535 entries and more.
 */

export type ZipEntry = {
  /** Names from the top of the archive down; the last is the entry's own. */
  path: readonly string[]
  modifiedAt: Date
} & (
  | {kind: 'folder'}
  | {
      kind: 'file'
      /** The content has at most this many bytes; `null` when not known. */
      maxBytes: number | null
      /** Read when the entry's turn comes. */
      content: () => AsyncIterable<Uint8Array>
    }
)

/** The largest value of a 32-bit field; it also marks «see the ZIP64 field». */
const MAX_32 = 0xffff_ffff
const MAX_16 = 0xffff

const VERSION_DEFLATE = 20
const VERSION_ZIP64 = 45
/** Unix, so external attributes carry the mode; specification 4.5. */
const MADE_BY = (3 << 8) | VERSION_ZIP64
const FLAG_DATA_DESCRIPTOR = 1 << 3
const FLAG_UTF8 = 1 << 11
const METHOD_STORED = 0
const METHOD_DEFLATE = 8
const FILE_MODE = 0o100644
const FOLDER_MODE = 0o040755
const MSDOS_FOLDER = 0x10

/** A «stored» deflate block holds at most this many bytes after a 5-byte header. */
const BLOCK_BYTES = 65_535
const BLOCK_HEADER_BYTES = 5
/** Output goes in chunks of this many blocks, about 1 MiB. */
const CHUNK_BLOCKS = 16

/** The deflated size of `bytes` at most: a header per block and a final empty one. */
const deflatedBound = (bytes: number) =>
  bytes + BLOCK_HEADER_BYTES * (Math.ceil(bytes / BLOCK_BYTES) + 1)

type EntryRecord = {
  name: Uint8Array
  flags: number
  method: number
  time: number
  date: number
  crc: number
  compressedBytes: number
  bytes: number
  offset: number
  /** The local header announced 8-byte sizes. */
  zip64Sizes: boolean
  folder: boolean
}

/**
 * The bytes of a ZIP archive of `entries`, in order, as they are ready. A
 * file entry's content is read only when the bytes before it are taken.
 */
export async function* zipArchive(
  entries: Iterable<ZipEntry>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder()
  const records: EntryRecord[] = []
  let offset = 0

  for (const entry of entries) {
    const folder = entry.kind === 'folder'
    const name = encoder.encode(entry.path.join('/') + (folder ? '/' : ''))
    const {time, date} = dosDateTime(entry.modifiedAt)
    const record: EntryRecord = {
      name,
      flags: FLAG_UTF8 | (folder ? 0 : FLAG_DATA_DESCRIPTOR),
      method: folder ? METHOD_STORED : METHOD_DEFLATE,
      time,
      date,
      crc: 0,
      compressedBytes: 0,
      bytes: 0,
      offset,
      zip64Sizes:
        entry.kind === 'file' &&
        (entry.maxBytes === null || deflatedBound(entry.maxBytes) >= MAX_32),
      folder,
    }
    const header = localHeader(record)
    yield header
    offset += header.length

    if (entry.kind === 'file') {
      const deflate = deflateStored()
      let crc = CRC_START
      for await (const chunk of entry.content()) {
        crc = crc32(crc, chunk)
        record.bytes += chunk.length
        for (const out of deflate.push(chunk)) {
          record.compressedBytes += out.length
          yield out
        }
      }
      const end = deflate.end()
      record.compressedBytes += end.length
      yield end
      record.crc = (crc ^ CRC_START) >>> 0
      // The header promised 4-byte sizes: the caller's `maxBytes` was wrong.
      if (!record.zip64Sizes && record.compressedBytes >= MAX_32)
        throw new Error(`${entry.path.join('/')} outgrew its maxBytes`)
      const descriptor = dataDescriptor(record)
      offset += record.compressedBytes + descriptor.length
      yield descriptor
    }
    records.push(record)
  }

  const directory = concat(records.map(centralRecord))
  yield directory
  yield endRecords(records.length, directory.length, offset)
}

function localHeader(record: EntryRecord): Uint8Array<ArrayBuffer> {
  const extra = record.zip64Sizes ? 20 : 0
  const {bytes, view} = buffer(30 + record.name.length + extra)
  view.setUint32(0, 0x04034b50, true)
  view.setUint16(4, record.zip64Sizes ? VERSION_ZIP64 : VERSION_DEFLATE, true)
  view.setUint16(6, record.flags, true)
  view.setUint16(8, record.method, true)
  view.setUint16(10, record.time, true)
  view.setUint16(12, record.date, true)
  // CRC and sizes come in the data descriptor; a folder has none.
  if (record.zip64Sizes) {
    view.setUint32(18, MAX_32, true)
    view.setUint32(22, MAX_32, true)
  }
  view.setUint16(26, record.name.length, true)
  view.setUint16(28, extra, true)
  bytes.set(record.name, 30)
  if (record.zip64Sizes) {
    // Sizes 0 for now: the data descriptor has them.
    view.setUint16(30 + record.name.length, 0x0001, true)
    view.setUint16(32 + record.name.length, 16, true)
  }
  return bytes
}

function dataDescriptor(record: EntryRecord): Uint8Array<ArrayBuffer> {
  const sizeBytes = record.zip64Sizes ? 8 : 4
  const {bytes, view} = buffer(8 + 2 * sizeBytes)
  view.setUint32(0, 0x08074b50, true)
  view.setUint32(4, record.crc, true)
  setSize(view, 8, record.compressedBytes, sizeBytes)
  setSize(view, 8 + sizeBytes, record.bytes, sizeBytes)
  return bytes
}

function centralRecord(record: EntryRecord): Uint8Array<ArrayBuffer> {
  const zip64Offset = record.offset >= MAX_32
  const zip64Fields = [
    ...(record.zip64Sizes ? [record.bytes, record.compressedBytes] : []),
    ...(zip64Offset ? [record.offset] : []),
  ]
  const extra = zip64Fields.length > 0 ? 4 + 8 * zip64Fields.length : 0
  const {bytes, view} = buffer(46 + record.name.length + extra)
  view.setUint32(0, 0x02014b50, true)
  view.setUint16(4, MADE_BY, true)
  view.setUint16(6, extra > 0 ? VERSION_ZIP64 : VERSION_DEFLATE, true)
  view.setUint16(8, record.flags, true)
  view.setUint16(10, record.method, true)
  view.setUint16(12, record.time, true)
  view.setUint16(14, record.date, true)
  view.setUint32(16, record.crc, true)
  view.setUint32(20, record.zip64Sizes ? MAX_32 : record.compressedBytes, true)
  view.setUint32(24, record.zip64Sizes ? MAX_32 : record.bytes, true)
  view.setUint16(28, record.name.length, true)
  view.setUint16(30, extra, true)
  view.setUint32(
    38,
    record.folder
      ? ((FOLDER_MODE << 16) | MSDOS_FOLDER) >>> 0
      : (FILE_MODE << 16) >>> 0,
    true,
  )
  view.setUint32(42, zip64Offset ? MAX_32 : record.offset, true)
  bytes.set(record.name, 46)
  if (extra > 0) {
    const at = 46 + record.name.length
    view.setUint16(at, 0x0001, true)
    view.setUint16(at + 2, 8 * zip64Fields.length, true)
    zip64Fields.forEach((value, index) =>
      view.setBigUint64(at + 4 + 8 * index, BigInt(value), true),
    )
  }
  return bytes
}

/** The end of central directory, after its ZIP64 record and locator when a value overflows. */
function endRecords(
  count: number,
  directoryBytes: number,
  directoryOffset: number,
): Uint8Array<ArrayBuffer> {
  const zip64 =
    count >= MAX_16 || directoryBytes >= MAX_32 || directoryOffset >= MAX_32
  const {bytes, view} = buffer(22 + (zip64 ? 56 + 20 : 0))
  let at = 0
  if (zip64) {
    view.setUint32(0, 0x06064b50, true)
    view.setBigUint64(4, 44n, true)
    view.setUint16(12, MADE_BY, true)
    view.setUint16(14, VERSION_ZIP64, true)
    view.setBigUint64(24, BigInt(count), true)
    view.setBigUint64(32, BigInt(count), true)
    view.setBigUint64(40, BigInt(directoryBytes), true)
    view.setBigUint64(48, BigInt(directoryOffset), true)
    view.setUint32(56, 0x07064b50, true)
    view.setBigUint64(64, BigInt(directoryOffset + directoryBytes), true)
    view.setUint32(72, 1, true)
    at = 76
  }
  view.setUint32(at, 0x06054b50, true)
  view.setUint16(at + 8, Math.min(count, MAX_16), true)
  view.setUint16(at + 10, Math.min(count, MAX_16), true)
  view.setUint32(at + 12, Math.min(directoryBytes, MAX_32), true)
  view.setUint32(at + 16, Math.min(directoryOffset, MAX_32), true)
  return bytes
}

/**
 * Deflate at level 0: the data in full «stored» blocks, about 1 MiB of them
 * per output chunk, then the rest in a final block.
 */
function deflateStored() {
  const pending = new Uint8Array(BLOCK_BYTES * CHUNK_BLOCKS)
  let filled = 0

  const blocks = (final: boolean) => {
    const count = final
      ? Math.max(1, Math.ceil(filled / BLOCK_BYTES))
      : filled / BLOCK_BYTES
    const out = new Uint8Array(filled + BLOCK_HEADER_BYTES * count)
    let read = 0
    let written = 0
    for (let index = 0; index < count; index++) {
      const length = Math.min(BLOCK_BYTES, filled - read)
      // BFINAL in the lowest bit, BTYPE 00 (stored), then LEN and its complement.
      out[written] = final && index === count - 1 ? 1 : 0
      out[written + 1] = length & 0xff
      out[written + 2] = length >>> 8
      out[written + 3] = ~length & 0xff
      out[written + 4] = (~length >>> 8) & 0xff
      out.set(pending.subarray(read, read + length), written + 5)
      read += length
      written += BLOCK_HEADER_BYTES + length
    }
    filled = 0
    return out
  }

  return {
    *push(chunk: Uint8Array): Generator<Uint8Array<ArrayBuffer>> {
      let offset = 0
      while (offset < chunk.length) {
        const take = Math.min(chunk.length - offset, pending.length - filled)
        pending.set(chunk.subarray(offset, offset + take), filled)
        filled += take
        offset += take
        if (filled === pending.length) yield blocks(false)
      }
    },
    end: () => blocks(true),
  }
}

const EARLIEST_DOS = new Date(1980, 0, 1)
const LATEST_DOS = new Date(2107, 11, 31, 23, 59, 58)

/** MS-DOS time and date in local time, 2-second steps, 1980–2107. */
function dosDateTime(moment: Date): {time: number; date: number} {
  const at =
    moment < EARLIEST_DOS
      ? EARLIEST_DOS
      : moment > LATEST_DOS
        ? LATEST_DOS
        : moment
  return {
    time:
      (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date:
      ((at.getFullYear() - 1980) << 9) |
      ((at.getMonth() + 1) << 5) |
      at.getDate(),
  }
}

const CRC_START = 0xffff_ffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (ISO-HDLC) carried over chunks: start with `CRC_START`, XOR with it at the end. */
function crc32(crc: number, bytes: Uint8Array): number {
  let c = crc
  for (let index = 0; index < bytes.length; index++)
    c = CRC_TABLE[(c ^ bytes[index]!) & 0xff]! ^ (c >>> 8)
  return c
}

function setSize(view: DataView, at: number, value: number, bytes: number) {
  if (bytes === 8) view.setBigUint64(at, BigInt(value), true)
  else view.setUint32(at, value, true)
}

function buffer(length: number) {
  const bytes = new Uint8Array(length)
  return {bytes, view: new DataView(bytes.buffer)}
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  )
  let at = 0
  for (const part of parts) {
    joined.set(part, at)
    at += part.length
  }
  return joined
}
