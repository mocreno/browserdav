import {Link} from '@tanstack/react-router'
import {useAtom, useAtomValue} from 'jotai'
import {
  ChevronDownIcon,
  FolderIcon,
  KeyRoundIcon,
  LockIcon,
  LogOutIcon,
  MenuIcon,
} from 'lucide-react'

import {Button} from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {KeyDialog} from '@/features/key/key-dialog'
import {
  connectionAtom,
  enteringKeyAtom,
  masterKeyAtom,
} from '@/features/session/session'
import {useSessionControls} from '@/features/session/use-session-controls'
import {PRODUCT_NAME} from '@/product'

/**
 * The product's name and what can be done with the session: apply or take
 * away the encryption key, disconnect. On a computer every action is a
 * button; on a phone the connected session's actions gather under «Меню», so
 * the name keeps its room.
 */
export function AppHeader() {
  const connection = useAtomValue(connectionAtom)
  const [masterKey, setMasterKey] = useAtom(masterKeyAtom)
  const [enteringKey, setEnteringKey] = useAtom(enteringKeyAtom)
  const {disconnect, dialog} = useSessionControls()
  const keyAction = masterKey
    ? {
        label: 'Убрать ключ шифрования',
        icon: <LockIcon />,
        run: () => setMasterKey(null),
      }
    : {
        label: 'Применить ключ шифрования',
        icon: <KeyRoundIcon />,
        run: () => setEnteringKey(true),
      }

  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80">
      <div className="mx-auto flex h-16 w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
        <Link
          to="/"
          className="flex min-h-10 items-center gap-2.5 rounded-md text-lg font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <FolderIcon className="size-4.5" />
          </span>
          {PRODUCT_NAME}
        </Link>
        {connection && (
          <>
            <nav
              aria-label="Сеанс"
              className="ml-3 hidden flex-1 items-center gap-2 md:flex">
              <Button variant="outline" onClick={keyAction.run}>
                {keyAction.icon}
                {keyAction.label}
              </Button>
              <span className="mr-2 ml-auto hidden max-w-56 truncate text-sm text-muted-foreground lg:block">
                {connection.login} · {new URL(connection.baseUrl).host}
              </span>
              <Button
                variant="outline"
                className="ml-auto lg:ml-0"
                onClick={disconnect}>
                <LogOutIcon />
                Отключиться
              </Button>
            </nav>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="ml-auto md:hidden">
                  <MenuIcon />
                  Меню
                  <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
                  {connection.login} · {new URL(connection.baseUrl).host}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={keyAction.run}>
                  {keyAction.icon}
                  {keyAction.label}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={disconnect}>
                  <LogOutIcon />
                  Отключиться
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {dialog}
            <KeyDialog
              open={enteringKey}
              onOpenChange={setEnteringKey}
              onKey={setMasterKey}
            />
          </>
        )}
      </div>
    </header>
  )
}
