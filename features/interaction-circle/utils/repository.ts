import { unwrap } from 'idb'
import { CIRCLE_INTERACTION_KINDS } from '~/schemas/interaction-circle/model'
import { logger } from '~/utils/logger'
import { mergeInteraction } from './aggregate'
import { getCircleDatabase, getRankingKey, toStoredRun } from './database'
import { ownerRange, RETENTION_MS, runCircleTransaction } from './transactions'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'
import type { CircleDatabaseSchema, CircleSourceRun } from './database'

export { readCircle, readCircleAccounts } from './readRanking'
export { deferCircleTabCleanup, recoverCircleRuns } from './recovery'
export type { CircleSourceRun } from './database'
/**
 * Commit the loss of ownership separately so an aborted delete or final status
 * update cannot make a reloaded document eligible for cleanup again.
 * @param ownerId - Account that opened the tab.
 * @param tabId - Browser tab at verification time.
 * @param url - Original document URL with the scan marker.
 * @param signal - Optional startup write deadline.
 * @returns Whether the independent release transaction committed.
 */
export async function recordCircleTabRelease(
  ownerId: string,
  tabId: number,
  url: string,
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  const key: [string, number, string] = [ownerId, tabId, url]
  const record = async () => {
    signal?.throwIfAborted()
    const tx = db.transaction('releasedTabs', 'readwrite')

    await runCircleTransaction(tx, () => tx.store.put(true, key), signal)
  }

  try {
    await record()
  } catch {
    // Retry a transient transaction abort. A full store must not prevent the
    // original delete from freeing space or the final status from committing.
    try {
      await record()
    } catch {
      logger.warn('Circle tab release could not be recorded')

      return false
    }
  }

  return true
}

/**
 * @param ownerId - Account about to start another portrait lookup.
 * @param signal - Scan lookup deadline.
 * @returns Earlier tabs still awaiting verified cleanup.
 */
export async function readAvatarTabs(ownerId: string, signal?: AbortSignal) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const tx = db.transaction(['avatarTabs', 'releasedTabs'])
  const range = ownerRange(ownerId)
  const [tabs, released] = await runCircleTransaction(
    tx,
    () =>
      Promise.all([
        tx.objectStore('avatarTabs').getAll(range),
        tx.objectStore('releasedTabs').getAllKeys(range),
      ]),
    signal,
  )

  const cutoff = Date.now() - RETENTION_MS

  return tabs.filter(
    tab =>
      tab.createdAtMs >= cutoff
      && !released.some(([, id, url]) => tab.tabId === id && tab.url === url),
  )
}

/**
 * Read the outstanding cleanup work before deleting this account's checkpoints.
 * @param ownerId - Account being cleared.
 * @param signal - Deadline for the optional pre-clear lookup.
 * @returns Temporary timeline and portrait documents still awaiting verification.
 */
export async function readPendingCircleTabs(
  ownerId: string,
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const range = ownerRange(ownerId)
  const tx = db.transaction(['runs', 'avatarTabs', 'releasedTabs'])
  const [runs, portraits, released] = await runCircleTransaction(
    tx,
    () =>
      Promise.all([
        tx.objectStore('runs').index('recovery').getAll(ownerId),
        tx.objectStore('avatarTabs').getAll(range),
        tx.objectStore('releasedTabs').getAllKeys(range),
      ]),
    signal,
  )
  const cutoff = Date.now() - RETENTION_MS
  const pending = portraits
    .filter(tab => tab.createdAtMs >= cutoff)
    .map(({ tabId, url }) => ({
      tabId,
      url,
    }))

  for (const { cleanupPending, tabId, url, updatedAtMs } of runs) {
    if (updatedAtMs >= cutoff && cleanupPending && tabId !== undefined) {
      pending.push({ tabId, url })
    }
  }

  return pending.filter(
    tab => !released.some(([, id, url]) => tab.tabId === id && tab.url === url),
  )
}

/**
 * Remember a temporary portrait tab until cleanup or user takeover.
 * @param ownerId - Owner of the serialized scan.
 * @param tab - Exact temporary document, including its random scan marker.
 * @param signal - Deadline for the initial portrait checkpoint.
 */
export async function saveAvatarTab(
  ownerId: string,
  tab: Omit<CircleDatabaseSchema['avatarTabs']['value'], 'createdAtMs'>,
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const tx = db.transaction('avatarTabs', 'readwrite')

  await runCircleTransaction(
    tx,
    () =>
      tx.store.add({ ...tab, createdAtMs: Date.now() }, [
        ownerId,
        tab.tabId,
        tab.url,
      ]),
    signal,
  )
}

/**
 * Remove only the verified document, even if a later session reused its tab ID.
 * @param ownerId - Owner of the scan.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Original URL including the scan marker.
 * @param onReleased - Retire the backup once either transaction commits.
 * @param signal - Optional startup write deadline.
 */
export async function removeAvatarTab(
  ownerId: string,
  tabId: number,
  url: string,
  onReleased?: () => void,
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  const key: [string, number, string] = [ownerId, tabId, url]

  const recorded = await recordCircleTabRelease(ownerId, tabId, url, signal)

  if (recorded) {
    onReleased?.()
  }

  signal?.throwIfAborted()
  const tx = db.transaction(['avatarTabs', 'releasedTabs'], 'readwrite')

  await runCircleTransaction(
    tx,
    async () => {
      await tx.objectStore('avatarTabs').delete(key)
      await tx.objectStore('releasedTabs').delete(key)
    },
    signal,
  )

  if (!recorded) {
    onReleased?.()
  }
}

/**
 * Check the effect of an irreversible clear in a new snapshot. A read on the
 * same stores must wait until the earlier transaction has released them.
 * @param ownerId - Account whose completion notification is delayed.
 * @param signal - Remaining time for independent confirmation.
 * @returns Whether every store has lost the account prefix.
 */
export async function isCircleAccountEmpty(
  ownerId: string,
  signal: AbortSignal,
) {
  const db = await getCircleDatabase()

  signal.throwIfAborted()
  const tx = db.transaction([
    'ranking',
    'profiles',
    'runs',
    'avatarTabs',
    'releasedTabs',
  ])
  const range = ownerRange(ownerId)
  const keys = await runCircleTransaction(
    tx,
    () =>
      Promise.all([
        tx
          .objectStore('ranking')
          .getKey(IDBKeyRange.bound(`${ownerId}:`, `${ownerId};`)),
        tx.objectStore('profiles').getKey(range),
        tx.objectStore('runs').getKey(range),
        tx.objectStore('avatarTabs').getKey(range),
        tx.objectStore('releasedTabs').getKey(range),
      ]),
    signal,
  )

  return keys.every(key => key === undefined)
}

/**
 * Document metadata collected before deleting the account in the same transaction.
 */
interface ClearedDocument {
  /**
   * Browser tab, absent for a scan interrupted before creation.
   */
  tabId: number | undefined
  /**
   * Marked address of the original document.
   */
  url: string
  /**
   * An expired checkpoint or durable release excludes this tab from automatic cleanup.
   */
  released: boolean
}

/**
 * Remove all local data belonging to one account.
 * @param ownerId - Verified account prefix.
 * @param signal - Prevent an expired clear from deleting subsequent scans.
 * @param onPendingCommit - A completion event is still outstanding after the transaction stopped accepting aborts.
 * @returns Documents whose independent backups can now be removed.
 */
export async function clearCircleAccount(
  ownerId: string,
  signal?: AbortSignal,
  onPendingCommit?: (documents: ClearedDocument[] | undefined) => void,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const tx = db.transaction(
    ['ranking', 'profiles', 'runs', 'avatarTabs', 'releasedTabs'],
    'readwrite',
  )
  const range = ownerRange(ownerId)

  // Read before deleting in the same transaction, including claims hidden by release records.
  return runCircleTransaction(
    tx,
    async () => {
      const [runs, avatars, releases] = await Promise.all([
        tx.objectStore('runs').index('recovery').getAll(ownerId),
        tx.objectStore('avatarTabs').getAll(range),
        tx.objectStore('releasedTabs').getAllKeys(range),
        // Decimal account IDs end at ':'. The next code point bounds exactly that prefix.
        tx
          .objectStore('ranking')
          .delete(IDBKeyRange.bound(`${ownerId}:`, `${ownerId};`)),
        tx.objectStore('profiles').delete(range),
        tx.objectStore('runs').delete(range),
        tx.objectStore('releasedTabs').delete(range),
        tx.objectStore('avatarTabs').delete(range),
      ])

      const retired = new Set(
        releases.map(([, tabId, url]) => JSON.stringify([tabId, url])),
      )

      const cutoff = Date.now() - RETENTION_MS

      return [...runs, ...avatars].map(tab => ({
        tabId: tab.tabId,
        url: tab.url,
        released:
          ('createdAtMs' in tab ? tab.createdAtMs : tab.updatedAtMs) < cutoff
          || retired.has(JSON.stringify([tab.tabId, tab.url])),
      }))
    },
    signal,
    onPendingCommit,
  )
}

/**
 * Merge duplicate observations inside the same transaction as progress.
 * @param run - Trusted tab binding and updated counters.
 * @param page - Validated page, omitted for status-only checkpoints.
 * @param onReleased - Retire the backup once either transaction commits.
 * @param signal - Optional startup write deadline.
 */
export async function saveCircle(
  run: CircleSourceRun,
  page?: CircleCapturePage,
  onReleased?: () => void,
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()
  const release =
    run.cleanupPending === false && run.tabId !== undefined
      ? ([run.ownerId, run.tabId, run.url] as [string, number, string])
      : undefined

  const recorded = release && (await recordCircleTabRelease(...release, signal))

  if (recorded) {
    onReleased?.()
  }

  signal?.throwIfAborted()
  const tx = db.transaction(
    ['ranking', 'profiles', 'runs', 'releasedTabs'],
    'readwrite',
  )
  const events = tx.objectStore('ranking').index('identity')
  const profiles = tx.objectStore('profiles')
  const { ownerId, source } = run
  const cutoff = Date.now() - RETENTION_MS

  await runCircleTransaction(
    tx,
    async () => {
      const peers = new Set<string>()
      const eventByKey = new Map<string, CircleCapturePage['events'][number]>()
      const profileById = new Map<
        string,
        CircleCapturePage['profiles'][number]
      >()

      for (const event of page?.events ?? []) {
        if (event.occurredAtMs < cutoff || event.peerId === ownerId) {
          continue
        }

        peers.add(event.peerId)
        peers.add(ownerId)
        const key = `${event.actionPostId}:${event.peerId}`
        const prior = eventByKey.get(key)

        if (
          !prior
          || CIRCLE_INTERACTION_KINDS.indexOf(event.kind)
            < CIRCLE_INTERACTION_KINDS.indexOf(prior.kind)
        ) {
          eventByKey.set(key, event)
        }
      }

      for (const profile of page?.profiles ?? []) {
        if (!peers.has(profile.userId)) {
          continue
        }

        const prior = profileById.get(profile.userId)

        profileById.set(profile.userId, {
          userId: profile.userId,
          handle: profile.handle ?? prior?.handle,
          avatarUrl: profile.avatarUrl ?? prior?.avatarUrl,
        })
      }

      // Queue native writes in request order. Transaction completion covers all of them,
      // including asynchronous errors, without a promise and listeners for every put.
      const ranking = unwrap(tx.objectStore('ranking'))
      const profileStore = unwrap(profiles)

      // Distinct keys can read concurrently. Keep all writes and the checkpoint in this transaction.
      await Promise.all([
        ...Array.from(eventByKey.values(), async event => {
          const old = await events.get([
            ownerId,
            event.peerId,
            event.actionPostId,
          ])
          const row = mergeInteraction(old, {
            ...event,
            ownerId,
            sources: [source],
          })

          if (row === old) {
            return
          }

          const key = getRankingKey(row)

          const previous = old && getRankingKey(old)

          if (previous && previous !== key) {
            ranking.delete(previous)
          }

          ranking.put(row, key)
        }),
        ...Array.from(profileById.values(), async profile => {
          const old = await profiles.get([ownerId, profile.userId])

          if (old && old.updatedAtMs > run.updatedAtMs) {
            return
          }

          const handle = profile.handle ?? old?.handle
          const avatarUrl = profile.avatarUrl ?? old?.avatarUrl

          // A newer timestamp must still advance the stale-update guard.
          if (
            old
            && old.updatedAtMs === run.updatedAtMs
            && old.handle === handle
            && old.avatarUrl === avatarUrl
          ) {
            return
          }

          profileStore.put({
            ownerId,
            userId: profile.userId,
            updatedAtMs: run.updatedAtMs,
            handle,
            avatarUrl,
          })
        }),
      ])
      // A cancelled page may already have committed before its completion
      // event arrived. Never replace that coverage with an older snapshot.
      const runs = tx.objectStore('runs')
      const previous =
        !page && run.status !== 'running'
          ? await runs.get([ownerId, run.runId, source])
          : undefined
      const checkpoint =
        previous && previous.pages > run.pages
          ? {
              ...run,
              pages: previous.pages,
              posts: previous.posts,
              excluded: previous.excluded,
              earliestMs: previous.earliestMs,
              latestMs: previous.latestMs,
            }
          : run

      await runs.put(toStoredRun(checkpoint))

      if (release) {
        await tx.objectStore('releasedTabs').delete(release)
      }
    },
    signal,
  )

  if (release && !recorded) {
    onReleased?.()
  }
}
/**
 * Fill a missing portrait without creating a participant or changing counts.
 * @param ownerId - Account whose scan requested the lookup.
 * @param profile - Verified response for the requested participant.
 * @param signal - Deadline for the profile update.
 */
export async function saveCircleAvatar(
  ownerId: string,
  profile: CircleCapturePage['profiles'][number],
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const tx = db.transaction('profiles', 'readwrite')

  await runCircleTransaction(
    tx,
    async () => {
      const old = await tx.store.get([ownerId, profile.userId])

      if (
        old
        && !old.avatarUrl
        && profile.avatarUrl
        && old.handle?.toLowerCase() === profile.handle?.toLowerCase()
      ) {
        await tx.store.put({
          ...old,
          avatarUrl: profile.avatarUrl,
          updatedAtMs: Date.now(),
        })
      }
    },
    signal,
  )
}
