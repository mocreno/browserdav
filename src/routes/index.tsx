import {createFileRoute} from '@tanstack/react-router'
import {useAtomValue} from 'jotai'

import {FileBrowser} from '@/features/files/file-browser'
import {pathFromSearch} from '@/features/files/folder-route'
import {connectionAtom, masterKeyAtom} from '@/features/session/session'
import {SignInCard} from '@/features/session/sign-in-card'

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): {folder?: string} =>
    typeof search.folder === 'string' ? {folder: search.folder} : {},
  component: HomeRoute,
})

/**
 * The one working screen: sign-in, then the folder of `?folder=`. The key is
 * entered among the files, by those who need it.
 */
function HomeRoute() {
  const {folder} = Route.useSearch()
  const connection = useAtomValue(connectionAtom)
  const masterKey = useAtomValue(masterKeyAtom)
  if (!connection) return <SignInCard />
  return (
    <FileBrowser
      // A folder of another connection would not exist here.
      key={`${connection.baseUrl} ${connection.login}`}
      scope={{connection, masterKey, path: pathFromSearch(folder)}}
    />
  )
}
