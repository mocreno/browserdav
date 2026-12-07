/**
 * The chunks of a stream, one at a time. Stopping early cancels the stream:
 * a download stops.
 */
export async function* chunksOf<Chunk>(
  stream: ReadableStream<Chunk>,
): AsyncGenerator<Chunk> {
  const reader = stream.getReader()
  let finished = false
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      yield value
    }
    finished = true
  } finally {
    if (!finished) await reader.cancel()
  }
}

/** More than this gathered in a Blob may not fit a phone's memory. */
export const FITS_PHONE_MEMORY_BYTES = 500 * 1024 * 1024

// Bytes are gathered into Blobs of about this size, so Chrome can move them
// to disk as they arrive; Safari keeps them in memory.
export const BLOB_GROUP_BYTES = 16 * 1024 * 1024

/** Bytes gathered into one Blob as they arrive, without one big array. */
export function blobGatherer() {
  const blobs: Blob[] = []
  let group: Uint8Array<ArrayBuffer>[] = []
  let groupBytes = 0
  const closeGroup = () => {
    blobs.push(new Blob(group))
    group = []
    groupBytes = 0
  }
  return {
    add(chunk: Uint8Array<ArrayBuffer>) {
      group.push(chunk)
      groupBytes += chunk.length
      if (groupBytes >= BLOB_GROUP_BYTES) closeGroup()
    },
    blob(): Blob {
      closeGroup()
      return new Blob(blobs)
    },
  }
}

export async function gatherBlob(
  chunks: AsyncIterable<Uint8Array<ArrayBuffer>>,
): Promise<Blob> {
  const gatherer = blobGatherer()
  for await (const chunk of chunks) gatherer.add(chunk)
  return gatherer.blob()
}
