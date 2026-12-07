/**
 * The WebDAV folder both scenarios run against, from the environment:
 * `DAV_URL` (full URL of the folder), `DAV_LOGIN`, `DAV_PASSWORD`.
 */
export function scenarioServer() {
  const env = (name: string) => {
    const value = process.env[name]
    if (!value) throw new Error(`Set ${name}`)
    return value
  }
  return {
    url: env('DAV_URL'),
    login: env('DAV_LOGIN'),
    password: env('DAV_PASSWORD'),
  }
}

/**
 * jsdom's page lives on the server's origin: its XHR checks CORS like a
 * browser, and the app may be served from the server itself.
 */
export const scenarioPageUrl = () =>
  process.env.DAV_URL
    ? `${new URL(process.env.DAV_URL).origin}/`
    : 'http://localhost/'
