import { browser } from '#imports'
import type { Settings } from './model'

/**
 * Credentials stay separate from settings shared with content scripts.
 */
export type Credentials = {
  /**
   * Provider token, empty when key storage is disabled.
   */
  key: string
  /**
   * Serialized provider-specific HTTP headers.
   */
  headers: string
  /**
   * Serialized generation parameters for this provider.
   */
  params: string
  /**
   * Service endpoint to which these credentials belong.
   */
  url: string
}

/**
 * Serialize options pages and background preference writes on the extension origin.
 */
export const AI_SETTINGS_LOCK = 'x-toolkit:ai-settings'

/**
 * Persist a single reviewed draft. Local credentials and the storage selector
 * change in one write, after session storage accepts any incoming credentials.
 * @param settings - Detached snapshot of the edited provider configuration.
 * @param secrets - Detached credentials including providers removed in this draft.
 * @param revision - Version read before the editor loaded its credentials.
 * @returns The new revision, or undefined when a newer draft has been committed.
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
      const persistent = provider.storage === 'local'
      const previous = persistent ? previousLocal : previousSession

      const saved = previous[key] as Credentials | undefined

      if (
        !saved
        || saved.key !== value.key
        || saved.headers !== value.headers
        || saved.params !== value.params
        || saved.url !== value.url
      ) {
        const changes = persistent ? localChanges : sessionChanges

        changes[key] = value
      }

      if (persistent && key in previousSession) {
        removeSession.push(key)
      } else if (!persistent && key in previousLocal) {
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

    // Session cleanup takes precedence over removing empty local slots.
    if (removeSession.length) {
      await session.remove(removeSession)
    }

    if (removeLocal.length) {
      await local.remove(removeLocal).catch(() => {})
    }

    return next
  })
}
