/**
 * Keeps the screen on while something long runs in the page (an upload): a
 * phone that locks itself hides the tab and the work stops. Refused on low
 * battery or a hidden page — the work goes on without it.
 */
export function keepScreenOn(): Promise<WakeLockSentinel | null> {
  if (!('wakeLock' in navigator)) return Promise.resolve(null)
  return navigator.wakeLock.request('screen').catch(() => null)
}
