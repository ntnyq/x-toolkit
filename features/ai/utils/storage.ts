import { browser } from '#imports'
import { AI_SETTINGS_LOCK } from '../constants/editor'
import type { Credentials, Settings } from '../types'

/**
 * Batch credential reads by storage area without loading unrelated extension data.
 * @param providers - Connections restored from the saved settings.
 * @returns Credentials by connection ID with empty fields for new connections.
 */
export async function readProviderCredentials(
  providers: Settings['providers'],
) {
  const localKeys: string[] = []
  const sessionKeys: string[] = []

  for (const provider of providers) {
    const keys = provider.storage === 'local' ? localKeys : sessionKeys

    keys.push(`aiSecret:${provider.id}`)
  }

  const [local, session]: [Record<string, unknown>, Record<string, unknown>] =
    await Promise.all([
      localKeys.length ? browser.storage.local.get(localKeys) : {},
      sessionKeys.length ? browser.storage.session.get(sessionKeys) : {},
    ])

  return Object.fromEntries(
    providers.map(provider => {
      const area = provider.storage === 'local' ? local : session
      const stored = area[`aiSecret:${provider.id}`] as Credentials | undefined

      return [
        provider.id,
        stored ?? { key: '', headers: '', params: '', url: provider.url },
      ] as const
    }),
  )
}

/**
 * Persist a single reviewed draft. Local credentials and the storage selector
 * change in one write, after session storage accepts any incoming credentials.
 * @param settings - Detached snapshot of the edited provider configuration.
 * @param secrets - Detached credentials including providers removed in this draft.
 * @param revision - Version read before the editor loaded its credentials.
 * @returns The committed revision and session cleanup status, or undefined for a stale draft.
 */
export function saveAiSettings(
  settings: Settings,
  secrets: Record<string, Credentials>,
  revision: string,
) {
  return navigator.locks.request(AI_SETTINGS_LOCK, async () => {
    const { local, session } = browser.storage
    const current = await local.get('aiRevision')

    if ((current['aiRevision'] ?? '') !== revision) {
      return
    }

    const next = crypto.randomUUID()
    const keys = Object.keys(secrets).map(id => `aiSecret:${id}`)
    const [previousLocal, previousSession] = await Promise.all([
      local.get(keys),
      session.get(keys),
    ])
    const localChanges: Record<string, unknown> = {
      aiSettings: settings,
      aiRevision: next,
    }
    const sessionChanges: Record<string, Credentials> = {}
    const removeLocal: string[] = []
    const removeSession: string[] = []

    for (const [id, secret] of Object.entries(secrets)) {
      const provider = settings.providers.find(item => item.id === id)
      const key = `aiSecret:${id}`

      if (!provider) {
        removeLocal.push(key, `aiConsent:${id}`)
        removeSession.push(key)
        continue
      }

      const value = {
        ...secret,
        url: provider.url,
        key: provider.storage === 'none' ? '' : secret.key,
      }
      const isPersistent = provider.storage === 'local'
      const previous = isPersistent ? previousLocal : previousSession

      const saved = previous[key] as Credentials | undefined

      if (
        !saved
        || saved.key !== value.key
        || saved.headers !== value.headers
        || saved.params !== value.params
        || saved.url !== value.url
      ) {
        const changes = isPersistent ? localChanges : sessionChanges

        changes[key] = value
      }

      if (isPersistent && key in previousSession) {
        removeSession.push(key)
      } else if (!isPersistent && key in previousLocal) {
        removeLocal.push(key)
      }
    }

    // Erase persistent secrets in the same commit as the selector. If the page
    // closes before cleanup, only null placeholders remain on disk.
    for (const key of removeLocal) {
      localChanges[key] = null
    }

    const staged = Object.keys(sessionChanges)

    if (staged.length) {
      await session.set(sessionChanges)
    }

    try {
      await local.set(localChanges)
    } catch (error) {
      // Restore overwritten session values and remove only newly staged keys.
      if (staged.length) {
        await session.remove(staged.filter(key => !(key in previousSession)))
        await session.set(
          Object.fromEntries(
            staged
              .filter(key => key in previousSession)
              .map(key => [key, previousSession[key]]),
          ),
        )
      }

      throw error
    }

    // The revision is committed. A later save rechecks the remaining session keys.
    let hasPendingSessionCleanup = false

    if (removeSession.length) {
      try {
        await session.remove(removeSession)
      } catch {
        hasPendingSessionCleanup = true
      }
    }

    if (removeLocal.length) {
      await local.remove(removeLocal).catch(() => {})
    }

    return {
      revision: next,
      hasPendingSessionCleanup,
    }
  })
}
