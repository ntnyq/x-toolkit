/**
 * Retry failed guards while the worker is alive, including periods without commands.
 * Each attempt has a shorter transaction deadline than the retry interval.
 */
const RELEASE_RETRY_MS = 5000
/**
 * Limit repeated writes during persistent failures to once per minute.
 */
const MAX_RELEASE_RETRY_MS = 60_000
/**
 * Pending guards retain their own backoff even when they share a snapshot.
 */
const releaseRetries = new Map<
  () => boolean,
  { due: number; delayMs: number }
>()
/**
 * Only one timer may dispatch retries before the snapshot microtask runs.
 */
let retryTimer: ReturnType<typeof setTimeout> | undefined
/**
 * Earliest deadline on the worker's monotonic clock, or infinity when idle.
 */
let nextRetryAt = Infinity

/**
 * @param due - Deadline of a new guard or the next surviving retry.
 */
function scheduleRetryTimer(due: number) {
  clearTimeout(retryTimer)
  nextRetryAt = Math.min(nextRetryAt, due)

  if (Number.isFinite(nextRetryAt)) {
    retryTimer = setTimeout(
      retryReleases,
      Math.ceil(nextRetryAt - performance.now()),
    )
  }
}

/**
 * Collect every due observation before the shared checkpoint read starts.
 */
function retryReleases() {
  const now = performance.now()

  nextRetryAt = Infinity

  for (const [retry, state] of releaseRetries) {
    if (state.due <= now) {
      if (!retry()) {
        releaseRetries.delete(retry)
        continue
      }

      state.delayMs = Math.min(MAX_RELEASE_RETRY_MS, state.delayMs * 2)
      state.due = now + state.delayMs
    }

    nextRetryAt = Math.min(nextRetryAt, state.due)
  }

  scheduleRetryTimer(nextRetryAt)
}

/**
 * @param retry - Retry the original token and return false once superseded.
 */
export function scheduleReleaseRetry(retry: () => boolean) {
  const due = performance.now() + RELEASE_RETRY_MS

  releaseRetries.set(retry, { due, delayMs: RELEASE_RETRY_MS })
  scheduleRetryTimer(due)
}
