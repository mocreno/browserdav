let running = 0

window.addEventListener('beforeunload', event => {
  if (running > 0) event.preventDefault()
})

/**
 * While the work runs, the browser asks before it closes or reloads the tab:
 * the work lives in the page and would be lost with it.
 */
export async function askBeforeClosingTab<Result>(
  work: () => Promise<Result>,
): Promise<Result> {
  running += 1
  try {
    return await work()
  } finally {
    running -= 1
  }
}
