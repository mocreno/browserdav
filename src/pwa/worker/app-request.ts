/** The outputs of one build, as absolute URLs. */
export type AppFiles = {
  /** The folder the build lives in (`<base>`): opens the shell too. */
  root: string
  /** `<base>index.html` */
  shell: string
  /** Every output of the build, the shell among them. */
  files: ReadonlySet<string>
}

/** The outputs named relative to the worker, which lies beside index.html. */
export function appFilesOf(
  workerUrl: string,
  fileNames: readonly string[],
): AppFiles {
  return {
    root: new URL('./', workerUrl).href,
    shell: new URL('index.html', workerUrl).href,
    files: new Set(fileNames.map(name => new URL(name, workerUrl).href)),
  }
}

/** A request the worker answers, and the cache entry it answers from. */
export type AppRequest = {kind: 'shell' | 'file'; cacheKey: string}

/**
 * Whether the worker answers a request: only a plain GET of one of the
 * build's own outputs. The query does not matter.
 *
 *     not GET, or with Authorization → null
 *     <base> or <base>index.html → the shell
 *     another output of the build → that file
 *     anything else: another origin, another path → null
 */
export function appRequestOf(
  request: Pick<Request, 'method' | 'url' | 'headers'>,
  app: AppFiles,
): AppRequest | null {
  if (request.method !== 'GET' || request.headers.has('authorization'))
    return null
  const url = new URL(request.url)
  const address = url.origin + url.pathname
  if (address === app.root || address === app.shell)
    return {kind: 'shell', cacheKey: app.shell}
  return app.files.has(address) ? {kind: 'file', cacheKey: address} : null
}

/**
 * Puts the build's files into `cache`; one that does not answer 2xx fails the
 * install, as `Cache.addAll` would. A redirected answer (a host that sends
 * `index.html` on to `./`) is stored as a plain one: a browser refuses a
 * redirected response from a worker for a page, and the app would not open
 * offline.
 */
export async function fillBuildCache(
  cache: {put(url: string, response: Response): Promise<unknown>},
  urls: Iterable<string>,
  fetchFile: (request: Request) => Promise<Response>,
): Promise<void> {
  await Promise.all(
    Array.from(urls, async url => {
      // `reload`: past the HTTP cache, so these are this build's very files.
      const response = await fetchFile(new Request(url, {cache: 'reload'}))
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      await cache.put(
        url,
        response.redirected
          ? new Response(response.body, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            })
          : response,
      )
    }),
  )
}
