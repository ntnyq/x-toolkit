import { browser } from '#imports'
import { AI_SETTINGS_LOCK } from '../constants/editor'
import { createUsage, resolveSettings } from './model'
import {
  getObsoleteSessionKeys,
  PENDING_SESSION_CLEANUP_KEY,
  removePendingSessionCredentials,
} from './sessionCleanup'
import type { AiUsage, Credentials, Settings } from '../types'

/**
 * Read a consistent draft and retry interrupted deletions before releasing the lock.
 * @returns Settings, counters and credentials from the same revision.
 */
export function readAiSnapshot() {
  return navigator.locks.request(AI_SETTINGS_LOCK, async () => {
    const stored = await browser.storage.local.get([
      'aiSettings',
      'aiUsage',
      'aiRevision',
      PENDING_SESSION_CLEANUP_KEY,
    ])
    const draft = resolveSettings(stored['aiSettings'] as Settings)
    const hasPendingSessionCleanup =
      !!stored[PENDING_SESSION_CLEANUP_KEY]
      && (await removePendingSessionCredentials(
        getObsoleteSessionKeys(
          stored[PENDING_SESSION_CLEANUP_KEY],
          draft.providers,
        ),
      ))

    return {
      draft,
      credentials: await readProviderCredentials(draft.providers),
      counters: { ...createUsage(), ...(stored['aiUsage'] as AiUsage) },
      revision:
        typeof stored['aiRevision'] === 'string' ? stored['aiRevision'] : '',
      hasPendingSessionCleanup,
    }
  })
}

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
    const current = await local.get([
      'aiRevision',
      'aiSettings',
      PENDING_SESSION_CLEANUP_KEY,
    ])

    if ((current['aiRevision'] ?? '') !== revision) {
      return
    }

    const next = crypto.randomUUID()
    // Include persisted connections even when a reloaded editor no longer holds their keys.
    const previousSettings = current['aiSettings'] as Settings | undefined
    const previousIds =
      previousSettings?.providers?.map(provider => provider.id) ?? []
    const providers = new Map<string, Settings['providers'][number]>(
      settings.providers.map(provider => [provider.id, provider]),
    )
    const ids = new Set([...previousIds, ...Object.keys(secrets)])
    const keys = Array.from(ids, id => `aiSecret:${id}`)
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
    const removeSession = new Set(
      getObsoleteSessionKeys(
        current[PENDING_SESSION_CLEANUP_KEY],
        settings.providers,
      ),
    )

    for (const id of ids) {
      const secret = secrets[id]
      const provider = providers.get(id)
      const key = `aiSecret:${id}`

      if (!provider) {
        removeLocal.push(key, `aiConsent:${id}`)
        removeSession.add(key)
        continue
      }

      if (!secret) {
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
        removeSession.add(key)
      } else if (!isPersistent && key in previousLocal) {
        removeLocal.push(key)
      }
    }

    // Erase persistent secrets in the same commit as the selector. If the page
    // closes before cleanup, only null placeholders remain on disk.
    for (const key of removeLocal) {
      localChanges[key] = null
    }

    if (removeSession.size || current[PENDING_SESSION_CLEANUP_KEY]) {
      localChanges[PENDING_SESSION_CLEANUP_KEY] = Array.from(
        removeSession,
        key => key.slice('aiSecret:'.length),
      )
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
    const hasPendingSessionCleanup =
      (removeSession.size > 0 || !!current[PENDING_SESSION_CLEANUP_KEY])
      && (await removePendingSessionCredentials([...removeSession]))

    if (removeLocal.length) {
      await local.remove(removeLocal).catch(() => {})
    }

    return {
      revision: next,
      hasPendingSessionCleanup,
    }
  })
}
