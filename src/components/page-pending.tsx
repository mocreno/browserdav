import {Spinner} from '@/components/ui/spinner'

/** A page waiting for its data; the router shows it only after `defaultPendingMs`. */
export function PagePending() {
  return (
    <output className="flex min-h-[40vh] items-center justify-center gap-2 text-muted-foreground">
      <Spinner />
      Загрузка…
    </output>
  )
}
