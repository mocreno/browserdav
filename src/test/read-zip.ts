import {crc32, inflateRawSync} from 'node:zlib'

/** One entry of a ZIP archive, as its central directory and local header describe it. */
export type ReadZipEntry = {
  name: string
  flags: number
  method: number
  versionNeeded: number
  /** MS-DOS time and date from the central directory. */
  time: number
  date: number
  externalAttributes: number
  offset: number
  /** The central record has a ZIP64 extra field. */
  zip64: boolean
  /** The local header has a ZIP64 extra field. */
  localZip64: boolean
  /** The content, inflated; its CRC and sizes checked against both records. */
  content: Buffer
}

export type ReadZip = {
  entries: ReadZipEntry[]
  /** The archive ends with a ZIP64 end record and its locator. */
  zip64End: boolean
}

/**
 * A strict reader for tests: every number the writer put in the central
 * directory, the local headers and the data descriptors must agree.
 */
export function readZip(archive: Uint8Array): ReadZip {
  const bytes = Buffer.from(archive.buffer, archive.byteOffset, archive.length)
  const end = bytes.length - 22
  if (bytes.readUInt32LE(end) !== 0x06054b50) throw new Error('No end record')
  let count = bytes.readUInt16LE(end + 10)
  let directoryOffset = bytes.readUInt32LE(end + 16)
  const zip64End = end >= 20 && bytes.readUInt32LE(end - 20) === 0x07064b50
  if (zip64End) {
    const record = Number(bytes.readBigUInt64LE(end - 12))
    if (bytes.readUInt32LE(record) !== 0x06064b50)
      throw new Error('No ZIP64 end record')
    count = Number(bytes.readBigUInt64LE(record + 32))
    directoryOffset = Number(bytes.readBigUInt64LE(record + 48))
  }

  const entries: ReadZipEntry[] = []
  let at = directoryOffset
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50)
      throw new Error(`No central record at ${at}`)
    const nameLength = bytes.readUInt16LE(at + 28)
    const extraLength = bytes.readUInt16LE(at + 30)
    const commentLength = bytes.readUInt16LE(at + 32)
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength)
    let compressed = bytes.readUInt32LE(at + 20)
    let size = bytes.readUInt32LE(at + 24)
    let offset = bytes.readUInt32LE(at + 42)
    const extra = readExtra(
      bytes.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength),
    )
    if (extra) {
      let field = 0
      const next = () => Number(extra.readBigUInt64LE(8 * field++))
      if (size === 0xffffffff) size = next()
      if (compressed === 0xffffffff) compressed = next()
      if (offset === 0xffffffff) offset = next()
    }
    const crc = bytes.readUInt32LE(at + 16)
    const flags = bytes.readUInt16LE(at + 8)
    const method = bytes.readUInt16LE(at + 10)

    if (bytes.readUInt32LE(offset) !== 0x04034b50)
      throw new Error(`No local header for ${name}`)
    const localNameLength = bytes.readUInt16LE(offset + 26)
    const localExtraLength = bytes.readUInt16LE(offset + 28)
    if (
      bytes.toString('utf8', offset + 30, offset + 30 + localNameLength) !==
        name ||
      bytes.readUInt16LE(offset + 6) !== flags ||
      bytes.readUInt16LE(offset + 8) !== method
    )
      throw new Error(`Local header of ${name} differs`)
    const localZip64 =
      readExtra(
        bytes.subarray(
          offset + 30 + localNameLength,
          offset + 30 + localNameLength + localExtraLength,
        ),
      ) !== null
    const dataStart = offset + 30 + localNameLength + localExtraLength
    const data = bytes.subarray(dataStart, dataStart + compressed)
    const content = method === 8 ? inflateRawSync(data) : Buffer.from(data)
    if (content.length !== size || crc32(content) !== crc)
      throw new Error(`Content of ${name} differs from its record`)
    if (flags & 0x08) {
      const descriptor = dataStart + compressed
      const wide = localZip64 ? 8 : 4
      const read = (field: number) =>
        wide === 8
          ? Number(bytes.readBigUInt64LE(descriptor + 8 + field * 8))
          : bytes.readUInt32LE(descriptor + 8 + field * 4)
      if (
        bytes.readUInt32LE(descriptor) !== 0x08074b50 ||
        bytes.readUInt32LE(descriptor + 4) !== crc ||
        read(0) !== compressed ||
        read(1) !== size
      )
        throw new Error(`Data descriptor of ${name} differs`)
    }

    entries.push({
      name,
      flags,
      method,
      versionNeeded: bytes.readUInt16LE(at + 6),
      time: bytes.readUInt16LE(at + 12),
      date: bytes.readUInt16LE(at + 14),
      externalAttributes: bytes.readUInt32LE(at + 38),
      offset,
      zip64: extra !== null,
      localZip64,
      content,
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return {entries, zip64End}
}

/** The data of the ZIP64 extra field (0x0001), or `null` when there is none. */
function readExtra(extra: Buffer): Buffer | null {
  let at = 0
  while (at + 4 <= extra.length) {
    const id = extra.readUInt16LE(at)
    const length = extra.readUInt16LE(at + 2)
    if (id === 0x0001) return extra.subarray(at + 4, at + 4 + length)
    at += 4 + length
  }
  return null
}
