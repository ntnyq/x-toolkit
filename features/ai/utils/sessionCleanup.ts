import { browser } from '#imports'
import type { Settings } from '../types'

/**
 * Persist only provider IDs alongside the committed settings until session cleanup succeeds.
 */
export const PENDING_SESSION_CLEANUP_KEY = 'aiPendingSessionCleanup'

/**
 * Ignore malformed entries and protect providers that now use session credentials.
 * @param raw - Cleanup journal from local storage.
 * @param providers - Connections from the committed revision.
 * @returns Session keys that are still obsolete.
 */
export function getObsoleteSessionKeys(
  raw: unknown,
  providers: Settings['providers'],
) {
  const activeSessionProviderIds = new Set<string>(
    providers.filter(p => p.storage !== 'local').map(p => p.id),
  )

  return Array.isArray(raw)
    ? raw
        .filter(
          (id): id is string =>
            typeof id === 'string' && !activeSessionProviderIds.has(id),
        )
        .map(id => `aiSecret:${id}`)
    : []
}

/**
 * Retry under the settings lock. Repeating a removal after interruption is safe.
 * @param keys - Obsolete session keys in the committed journal.
 * @returns Whether cleanup needs another attempt.
 */
export async function removePendingSessionCredentials(keys: string[]) {
  try {
    if (keys.length) {
      await browser.storage.session.remove(keys)
    }

    await browser.storage.local.remove([PENDING_SESSION_CLEANUP_KEY])

    return false
  } catch {
    return true
  }
}
