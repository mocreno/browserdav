import {fromHttpDate} from './time'

/**
 * A WebDAV client of one folder on a server (RFC 4918, quota from RFC 4331).
 * Paths are lists of names below that folder; each name is one URL segment.
 */
export type DavConnection = {
  /** Absolute URL of the folder, ends with `/`. */
  baseUrl: string
  login: string
  password: string
}

export type DavPath = readonly string[]

/**
 * What a path names. A folder is addressed with a trailing slash, as RFC 4918
 * (5.2) asks of clients: some servers refuse a folder without it, others
 * answer with a redirect.
 */
export type DavKind = 'folder' | 'file'

export type DavMethod = 'PROPFIND' | 'MKCOL' | 'PUT' | 'GET' | 'DELETE' | 'MOVE'

export type DavEntry = {
  /** The last segment of its `href`, decoded: the name to address it by. */
  name: string
  kind: DavKind
  /** `null` for folders and when the server does not say. */
  sizeBytes: number | null
  /** ISO moment, when the server says. */
  modifiedAt: string | null
}

/** Each part only when the server reports it. */
export type DavQuota = {usedBytes: number | null; freeBytes: number | null}

export type DavListing = {entries: DavEntry[]; quota: DavQuota | null}

/** The server answered a status the request does not succeed with. */
export class DavStatusError extends Error {
  name = 'DavStatusError'
  constructor(
    readonly method: DavMethod,
    readonly status: number,
  ) {
    super(`WebDAV ${method} answered ${status}`)
  }
}

/**
 * No answer reached the page: no network, a wrong address, the connection
 * broke, or the server does not allow this site (no CORS headers).
 */
export class DavUnreachable extends Error {
  name = 'DavUnreachable'
}

/** A short request (`SHORT_REQUEST_MS`) got no whole answer in time. */
export class DavNoAnswer extends Error {
  name = 'DavNoAnswer'
  constructor(readonly method: DavMethod) {
    super(`WebDAV ${method} got no answer in time`)
  }
}

/** A 207 whose body is no `DAV:multistatus` document. */
export class DavMalformedAnswer extends Error {
  name = 'DavMalformedAnswer'
  constructor(readonly method: DavMethod) {
    super(`WebDAV ${method} answered 207 without a multistatus`)
  }
}

export function davUrl(
  connection: Pick<DavConnection, 'baseUrl'>,
  path: DavPath,
  kind: DavKind,
): string {
  const url = connection.baseUrl + path.map(encodeURIComponent).join('/')
  return kind === 'folder' && path.length > 0 ? `${url}/` : url
}

function authorization({login, password}: DavConnection): string {
  const bytes = new TextEncoder().encode(`${login}:${password}`)
  return `Basic ${btoa(String.fromCharCode(...bytes))}`
}

/**
 * PROPFIND, MKCOL, MOVE and DELETE get this long for the whole answer, body
 * included; uploads and downloads take as long as they take.
 */
export const SHORT_REQUEST_MS = 60_000

/**
 * A request about names, not content, with its body read whole.
 *
 *     2xx → status and body
 *     other status → DavStatusError
 *     no answer, or the connection broke in the body → DavUnreachable
 *     nothing whole within SHORT_REQUEST_MS → DavNoAnswer
 */
async function request(
  connection: DavConnection,
  method: Exclude<DavMethod, 'GET' | 'PUT'>,
  url: string,
  {headers = {}, body}: {headers?: Record<string, string>; body?: string} = {},
): Promise<{status: number; text: string}> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), SHORT_REQUEST_MS)
  try {
    const response = await fetch(url, {
      method,
      headers: {authorization: authorization(connection), ...headers},
      body,
      // Basic credentials go only in our header: the browser must neither add
      // its remembered ones nor cache answers of another login.
      credentials: 'omit',
      cache: 'no-store',
      signal: timeout.signal,
    })
    if (!response.ok) throw new DavStatusError(method, response.status)
    return {status: response.status, text: await response.text()}
  } catch (error) {
    if (timeout.signal.aborted) throw new DavNoAnswer(method)
    // fetch and a body read reject with TypeError only when the answer did not arrive.
    throw error instanceof TypeError ? new DavUnreachable(url) : error
  } finally {
    clearTimeout(timer)
  }
}

const LISTING_PROPS = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop>
<d:resourcetype/><d:getcontentlength/><d:getlastmodified/>
<d:quota-used-bytes/><d:quota-available-bytes/>
</d:prop></d:propfind>`

/** The folder's members and the space the server reports for it. */
export async function listFolder(
  connection: DavConnection,
  path: DavPath,
): Promise<DavListing> {
  const url = davUrl(connection, path, 'folder')
  const {status, text} = await request(connection, 'PROPFIND', url, {
    headers: {depth: '1', 'content-type': 'application/xml; charset=utf-8'},
    body: LISTING_PROPS,
  })
  // Any other success means the address is not a WebDAV folder.
  if (status !== 207) throw new DavStatusError('PROPFIND', status)
  return parseListing(text, url)
}

const DAV = 'DAV:'

const davChildren = (element: Element, name: string) =>
  Array.from(element.children).filter(
    child => child.namespaceURI === DAV && child.localName === name,
  )

/** The `DAV:multistatus` of a 207, or `DavMalformedAnswer`. */
function multistatusOf(xml: string, method: DavMethod): Element {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  const root = document.documentElement
  if (
    root.namespaceURI !== DAV ||
    root.localName !== 'multistatus' ||
    // Browsers put the parser's complaint inside a document that broke midway.
    document.getElementsByTagName('parsererror').length > 0
  )
    throw new DavMalformedAnswer(method)
  return root
}

/** The code of a status line, `HTTP/1.1 423 Locked` → 423. */
const statusCode = (line: string | null | undefined) =>
  Number(/^\S+\s+(\d{3})/.exec(line?.trim() ?? '')?.[1] ?? Number.NaN)

/** A segment as a name; a `%` the server left unescaped stands for itself. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch (error) {
    if (error instanceof URIError) return segment
    throw error
  }
}

/** Decoded path segments; compared in NFC, as servers on macOS answer in NFD. */
const segmentsOf = (url: URL) =>
  url.pathname.split('/').filter(Boolean).map(decodeSegment)

const samePath = (a: string[], b: string[]) =>
  a.length === b.length &&
  a.every((segment, index) => segment.normalize() === b[index]!.normalize())

/**
 * A name the app can address as one segment and unpack anywhere. `%2F` or
 * `%5C` in an `href` decode to a separator: no file system has such a member.
 */
const isMemberName = (name: string) =>
  name !== '.' && name !== '..' && !/[/\\]/.test(name)

/**
 * A `207 Multi-Status` of a `Depth: 1` PROPFIND of `folderUrl`. The folder
 * itself is recognised by its `href` (absolute URL, absolute or relative
 * path, any percent-encoding, with or without a trailing slash) wherever it
 * stands; every other response is a member, unless its name would hold a
 * separator.
 */
export function parseListing(xml: string, folderUrl: string): DavListing {
  const multistatus = multistatusOf(xml, 'PROPFIND')
  const folder = segmentsOf(new URL(folderUrl))
  const entries: DavEntry[] = []
  let quota: DavQuota | null = null
  for (const response of davChildren(multistatus, 'response')) {
    const href = davChildren(response, 'href')[0]?.textContent.trim() ?? ''
    const segments = segmentsOf(new URL(href, folderUrl))
    const props = foundProps(response)
    if (samePath(segments, folder)) quota = quotaOf(props)
    // A member the server could not describe has no properties to show.
    else if (props.size > 0 && isMemberName(segments.at(-1)!))
      entries.push(entryOf(segments.at(-1)!, props))
  }
  return {entries, quota}
}

/** Properties from the `propstat`s that succeeded; the rest are «not found». */
function foundProps(response: Element): Map<string, Element> {
  const props = new Map<string, Element>()
  for (const propstat of davChildren(response, 'propstat')) {
    const status = statusCode(davChildren(propstat, 'status')[0]?.textContent)
    if (status < 200 || status > 299) continue
    for (const prop of davChildren(propstat, 'prop'))
      for (const property of Array.from(prop.children))
        if (property.namespaceURI === DAV)
          props.set(property.localName, property)
  }
  return props
}

/** A byte count; servers write a negative or a huge one for «unknown». */
function bytesProp(props: Map<string, Element>, name: string): number | null {
  const text = props.get(name)?.textContent.trim()
  if (!text) return null
  const bytes = Number(text)
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null
}

function entryOf(name: string, props: Map<string, Element>): DavEntry {
  const resourceType = props.get('resourcetype')
  const isFolder =
    resourceType !== undefined &&
    davChildren(resourceType, 'collection').length > 0
  const modified = props.get('getlastmodified')?.textContent.trim()
  return {
    name,
    kind: isFolder ? 'folder' : 'file',
    sizeBytes: isFolder ? null : bytesProp(props, 'getcontentlength'),
    modifiedAt: modified ? fromHttpDate(modified) : null,
  }
}

function quotaOf(props: Map<string, Element>): DavQuota | null {
  const quota = {
    usedBytes: bytesProp(props, 'quota-used-bytes'),
    freeBytes: bytesProp(props, 'quota-available-bytes'),
  }
  return quota.usedBytes === null && quota.freeBytes === null ? null : quota
}

export async function createFolder(
  connection: DavConnection,
  path: DavPath,
): Promise<void> {
  await request(connection, 'MKCOL', davUrl(connection, path, 'folder'))
}

/** File or folder, with everything inside. */
export async function deleteItem(
  connection: DavConnection,
  path: DavPath,
  kind: DavKind,
): Promise<void> {
  const {status, text} = await request(
    connection,
    'DELETE',
    davUrl(connection, path, kind),
  )
  if (status === 207) throwMultistatusFailure('DELETE', text)
}

/**
 * Rename and move are one MOVE. `Overwrite: F`: a taken name is 412, never a
 * silent replacement. `Destination` is an absolute URL (RFC 4918), a folder's
 * with its slash too.
 */
export async function moveItem(
  connection: DavConnection,
  from: DavPath,
  to: DavPath,
  kind: DavKind,
): Promise<void> {
  const {status, text} = await request(
    connection,
    'MOVE',
    davUrl(connection, from, kind),
    {headers: {destination: davUrl(connection, to, kind), overwrite: 'F'}},
  )
  if (status === 207) throwMultistatusFailure('MOVE', text)
}

/**
 * DELETE and MOVE of a folder answer 207 when some members failed, with a
 * status per member. `424 Failed Dependency` only follows another failure,
 * so the first other status says what happened.
 */
export function throwMultistatusFailure(method: DavMethod, xml: string): void {
  const failed = Array.from(
    multistatusOf(xml, method).getElementsByTagNameNS(DAV, 'status'),
  )
    .map(status => statusCode(status.textContent))
    .filter(status => status >= 300)
  if (failed.length === 0) return
  throw new DavStatusError(
    method,
    failed.find(status => status !== 424) ?? failed[0]!,
  )
}

/** fetch rejects with TypeError only when no response arrived. */
async function fetchOrUnreachable(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (error) {
    throw error instanceof TypeError ? new DavUnreachable(url) : error
  }
}

/**
 * The file's body as it arrives. Redirects are followed as fetch does: a
 * server may send the bytes from another origin, and the browser drops
 * `Authorization` there by itself.
 */
export async function downloadFile(
  connection: DavConnection,
  path: DavPath,
  {signal}: {signal?: AbortSignal} = {},
): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
  const response = await fetchOrUnreachable(davUrl(connection, path, 'file'), {
    headers: {authorization: authorization(connection)},
    credentials: 'omit',
    cache: 'no-store',
    signal,
  })
  if (!response.ok || !response.body)
    throw new DavStatusError('GET', response.status)
  return unreachableOnBreak(response.body)
}

/** A body read rejects with TypeError when the connection breaks mid-way. */
function unreachableOnBreak(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader()
  return new ReadableStream({
    async pull(controller) {
      const {done, value} = await reader.read().catch((error: unknown) => {
        throw error instanceof TypeError ? new DavUnreachable() : error
      })
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => reader.cancel(reason),
  })
}

/**
 * PUT of a whole body, with the body's type when it has one. XHR, not fetch:
 * only XHR reports upload progress, and a streamed fetch body needs HTTP/2.
 * The server replaces a file of the same name.
 */
export function uploadFile(
  connection: DavConnection,
  path: DavPath,
  body: Blob,
  {
    onProgress,
    signal,
  }: {onProgress?: (fraction: number) => void; signal?: AbortSignal} = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'))
      return
    }
    const url = davUrl(connection, path, 'file')
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('authorization', authorization(connection))
    xhr.setRequestHeader(
      'content-type',
      body.type || 'application/octet-stream',
    )
    xhr.upload.addEventListener('progress', event => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total)
    })
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status <= 299) resolve()
      else reject(new DavStatusError('PUT', xhr.status))
    })
    xhr.addEventListener('error', () => reject(new DavUnreachable(url)))
    xhr.addEventListener('abort', () =>
      reject(new DOMException('Upload aborted', 'AbortError')),
    )
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(body)
  })
}
