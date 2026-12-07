import {atom, getDefaultStore} from 'jotai'

import {PersonFacingError} from '@/lib/person-facing-error'
import {DavStatusError, listFolder, type DavConnection} from '@/lib/webdav'

export type Connection = DavConnection

/**
 * Lives only in this tab's memory: a reload asks again. The browser may
 * offer to remember the login and password — the form is a sign-in form.
 */
export const connectionAtom = atom<Connection | null>(null)

/**
 * The key of the phrase or password: `null` until entered and after it is
 * taken away. Lives only in memory, never in storage.
 */
export const masterKeyAtom = atom<CryptoKey | null>(null)

/** The window where the key is entered is open: the header and the files both open it. */
export const enteringKeyAtom = atom(false)

/** Why the server ended the connection; shown over the sign-in form. */
export const disconnectReasonAtom = atom<string | null>(null)

/** What the sign-in form starts with. Never a password. */
export type SignInDefaults = {address: string; login: string}

/** The three fields of the sign-in form. */
export type SignInFields = SignInDefaults & {password: string}

/** Address and login of the last connection in this tab, to sign in again. */
export const lastSignInAtom = atom<SignInDefaults | null>(null)

/** The address does not read as an address at all. */
export class AddressRejected extends PersonFacingError {
  name = 'AddressRejected'
}

function parseUrl(text: string, base?: string): URL | null {
  try {
    return new URL(text, base)
  } catch {
    return null
  }
}

/**
 * The fields one pasted line fills: a folder URL with the login and the
 * password in it, `https://<login>:<password>@host/path/` (RFC 3986 userinfo,
 * each `encodeURIComponent`-ed). The address is the same URL without them —
 * `fetch` refuses a URL with credentials. No login or no password in it is
 * `''`. `null` when the text is no http(s) URL or its encoding is broken.
 */
export function signInFieldsOfUrl(text: string): SignInFields | null {
  const url = parseUrl(text.trim())
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null
  let login: string
  let password: string
  try {
    login = decodeURIComponent(url.username)
    password = decodeURIComponent(url.password)
  } catch {
    return null
  }
  url.username = ''
  url.password = ''
  return {address: url.href, login, password}
}

/**
 * The folder URL of what the person typed: `https://` when no scheme was
 * typed, a path on this site when it starts with `/`; always with a
 * trailing slash. `null` when it is no web address.
 */
export function folderUrlOf(address: string): string | null {
  const text = address.trim()
  const url = text.startsWith('/')
    ? parseUrl(text, location.href)
    : parseUrl(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname)
    return null
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

/** Lists the folder: checks the address, the login and the password at once. */
export async function connect({
  address,
  login,
  password,
}: SignInFields): Promise<Connection> {
  const baseUrl = folderUrlOf(address)
  if (!baseUrl)
    throw new AddressRejected(
      'Это не похоже на адрес сервера. Адрес выглядит так: https://example.com/files/',
    )
  const connection = {baseUrl, login: login.trim(), password}
  await listFolder(connection, [])
  return connection
}

/** A 401 in the middle of work: the server no longer takes the password. */
export function disconnectIfSignedOut(error: unknown): void {
  if (!(error instanceof DavStatusError) || error.status !== 401) return
  const store = getDefaultStore()
  // While signing in, the form says it itself.
  if (!store.get(connectionAtom)) return
  // Whoever signs in next in this tab enters the phrase again.
  store.set(masterKeyAtom, null)
  store.set(enteringKeyAtom, false)
  store.set(connectionAtom, null)
  store.set(
    disconnectReasonAtom,
    'Сервер перестал принимать ваш логин и пароль — возможно, пароль сменили. Войдите снова.',
  )
}
