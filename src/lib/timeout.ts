// Race a promise against a deadline. If the deadline wins, run the optional
// onTimeout hook (for example, to cancel the underlying work) and reject.
// The original promise keeps running; callers that can cancel it should do so
// in onTimeout.

export class TimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`${label} timed out after ${ms} ms`)
    this.name = 'TimeoutError'
  }
}

export async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  label: string,
  onTimeout?: () => Promise<unknown> | void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Fire and forget: a failing cleanup must not hide the timeout itself.
      Promise.resolve()
        .then(() => onTimeout?.())
        .catch((err: unknown) => console.error(`[timeout] cleanup for ${label} failed:`, err))
      reject(new TimeoutError(label, ms))
    }, ms)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}
