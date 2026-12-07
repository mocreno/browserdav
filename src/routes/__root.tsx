import {createRootRoute, Outlet} from '@tanstack/react-router'

import {AppHeader} from '@/components/app-header'
import {PagePending} from '@/components/page-pending'
import {NotFound} from '@/features/errors/not-found'
import {StatusAlerts} from '@/pwa/status-alerts'

export const Route = createRootRoute({
  component: RootLayout,
  // Shown by the router only after `defaultPendingMs`, so no delay of its own.
  pendingComponent: PagePending,
  notFoundComponent: NotFound,
})

function RootLayout() {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 md:py-8">
        <StatusAlerts />
        <Outlet />
      </main>
    </div>
  )
}
