import {useTimeout} from '@reactuses/core'

/** How long data may be missing before the page admits that it is loading. */
export const LOADING_DELAY_MS = 1000

/**
 * `false` for the first `ms` after mount, then `true`: a placeholder shown
 * only after it never flashes for an answer that comes fast.
 */
export function useDelayPassed(ms = LOADING_DELAY_MS): boolean {
  const [waiting] = useTimeout(ms)
  return !waiting
}
