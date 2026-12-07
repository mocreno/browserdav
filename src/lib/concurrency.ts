/**
 * Runs the tasks given to it at most `max` at a time; the rest wait their
 * turn in the order they came. A finished task hands its place straight to
 * the next one waiting.
 */
export function concurrencyLimit(max: number) {
  let running = 0
  const waiting: (() => void)[] = []
  return async <Result>(task: () => Promise<Result>): Promise<Result> => {
    if (running < max) running++
    else await new Promise<void>(resolve => waiting.push(resolve))
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}
