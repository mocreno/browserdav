import {atom, getDefaultStore, useAtom} from 'jotai'

/** Chromium's `beforeinstallprompt`; the DOM typings lack it. */
type InstallPromptEvent = Event & {prompt(): Promise<unknown>}

const installPromptAtom = atom<InstallPromptEvent | null>(null)

/** The browser makes its offer once per page, maybe before React mounts. */
export function keepInstallOffer(): void {
  const store = getDefaultStore()
  addEventListener('beforeinstallprompt', event => {
    // The app's own button offers it instead of the browser's banner.
    event.preventDefault()
    store.set(installPromptAtom, event as InstallPromptEvent)
  })
  addEventListener('appinstalled', () => store.set(installPromptAtom, null))
}

/**
 * How this tab can install the app.
 *
 * - `dialog`: the browser (Chromium) has an offer; `install()` opens its own
 *   install dialog. It can be shown once: afterwards the offer is gone.
 * - `home-screen`: Safari and the other browsers of iPhone and iPad offer
 *   nothing; the person adds the app through «На экран „Домой“».
 */
export type InstallOffer =
  {kind: 'dialog'; install: () => void} | {kind: 'home-screen'}

/**
 * `null` when the app already runs installed or the browser has no way to
 * install it (Firefox, desktop Safari).
 *
 *     open as an installed app (display-mode: standalone) → null
 *     the browser made an offer → dialog
 *     iPhone or iPad, in a tab (`navigator.standalone === false`) → home-screen
 *     anything else → null
 */
export function useInstallOffer(): InstallOffer | null {
  const [prompt, setPrompt] = useAtom(installPromptAtom)
  if (matchMedia('(display-mode: standalone)').matches) return null
  if (prompt)
    return {
      kind: 'dialog',
      install: () => {
        setPrompt(null)
        void prompt.prompt()
      },
    }
  // Only the browsers of iPhone and iPad have it; in the added app it is true.
  const {standalone} = navigator as Navigator & {standalone?: boolean}
  return standalone === false ? {kind: 'home-screen'} : null
}
