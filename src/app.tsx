import {StrictMode, useState} from 'react'

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {
  createHashHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'

import {Toaster} from '@/components/ui/sonner'
import {RouteError} from '@/features/errors/route-error'
import {disconnectIfSignedOut} from '@/features/session/session'
import {LOADING_DELAY_MS} from '@/hooks/use-delay-passed'
import {DavStatusError} from '@/lib/webdav'

import {routeTree} from './routeTree.gen'

function createQueryClient() {
  return new QueryClient({
    // A changed password turns every request into 401: back to sign-in.
    queryCache: new QueryCache({onError: disconnectIfSignedOut}),
    mutationCache: new MutationCache({onError: disconnectIfSignedOut}),
    defaultOptions: {
      queries: {
        // Other programs change the same folders: no long trust.
        staleTime: 10_000,
        // A 4xx repeats on retry; a broken connection or a 5xx may not.
        retry: (failureCount, error) =>
          failureCount < 1 &&
          !(error instanceof DavStatusError && error.status < 500),
        // With no network a request fails at once and says so (the default
        // waits for the network to come back with a spinner and no words).
        networkMode: 'always',
      },
      mutations: {networkMode: 'always'},
    },
  })
}

function createAppRouter() {
  return createRouter({
    routeTree,
    // Static hosting serves only files: the route lives after `#` (README).
    history:
      import.meta.env.VITE_HASH_HISTORY === '1'
        ? createHashHistory()
        : undefined,
    defaultErrorComponent: RouteError,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    // Cached data renders at once; without cache the placeholder waits a second.
    defaultPendingMs: LOADING_DELAY_MS,
    defaultPendingMinMs: 400,
    scrollRestoration: true,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}

/** The whole client; the UI scenario renders it as `main.tsx` does. */
export function App() {
  const [queryClient] = useState(createQueryClient)
  const [router] = useState(createAppRouter)
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster duration={6000} containerAriaLabel="Уведомления" />
      </QueryClientProvider>
    </StrictMode>
  )
}
