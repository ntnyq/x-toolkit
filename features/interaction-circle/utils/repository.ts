import { openDB } from 'idb'
import {
  CIRCLE_INTERACTION_KINDS,
  CIRCLE_RETENTION_DAYS,
} from '~/schemas/interaction-circle/model'
import { aggregateInteractions } from './aggregate'
import type { DBSchema, IDBPTransaction } from 'idb'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type {
  CircleCapturePage,
  CircleSource,
} from '~/schemas/interaction-circle/model'
import type { CircleInteraction } from './aggregate'

/**
 * Rolling retention window for local records and scan history.
 */
const RETENTION_MS = CIRCLE_RETENTION_DAYS * 86400000

/**
 * Source checkpoint committed atomically with its page.
 */
export type CircleSourceRun = {
  ownerHandle?: string
  ownerId: string
  runId: string
  source: CircleSource
  range: CircleQuery['range']
  updatedAtMs: number
  status:
    | 'running'
    | 'interrupted'
    | 'cancelled'
    | 'accountChanged'
    | 'rateLimit'
    | 'denied'
    | 'invalid'
    | 'timeout'
    | 'end'
    | 'boundary'
    | 'idle'
    | 'limit'
    | 'detached'
    | 'error'
  pages: number
  posts: number
  excluded: number
  earliestMs?: number
  latestMs?: number
  /**
   * Retry tab cleanup independently of the saved collection outcome.
   */
  cleanupPending?: boolean
  /**
   * Failed startup attempts, used to prioritize tabs skipped by the deadline.
   */
  cleanupAttempts?: number
  tabId?: number
  url: string
}
/**
 * Account-prefixed keys keep local rankings isolated.
 */
interface CircleDatabaseSchema extends DBSchema {
  /**
   * One row per peer touched by an action, indexed by action time.
   */
  events: {
    key: [string, string, string]
    value: CircleInteraction
    indexes: { period: [string, number]; time: number; peer: [string, string] }
  }
  /**
   * Public identity fields for participants.
   */
  profiles: {
    key: [string, string]
    value: CircleCapturePage['profiles'][number] & {
      ownerId: string
      updatedAtMs: number
    }
  }
  /**
   * Per-source status, including incomplete reads.
   */
  runs: { key: [string, string, CircleSource]; value: CircleSourceRun }
  /**
   * Each portrait lookup has its own checkpoint. Older workers keyed it by owner alone.
   */
  avatarTabs: {
    /**
     * Owner, browser tab ID and original URL, or the legacy owner ID until recovery.
     */
    key: string | [string, number, string]
    value: Required<Pick<CircleSourceRun, 'tabId' | 'url'>> & {
      /**
       * Stable participant ID for deduplication across scans and handle changes.
       * Older checkpoints identify the participant only by the profile URL.
       */
      peerId?: string
      /**
       * Start of the local retention window in epoch milliseconds, absent in legacy records.
       */
      createdAtMs?: number
      /**
       * Failed startup attempts, independent of the original retention window.
       */
      cleanupAttempts?: number
    }
  }
}

/**
 * Open lazily so ordinary browsing never starts a scan.
 * @returns Connection shared by serialized writes and concurrent queries.
 */
function openCircleDatabase() {
  return openDB<CircleDatabaseSchema>('x-toolkit-interaction-circle', 2, {
    upgrade(db, oldVersion) {
      db.createObjectStore('avatarTabs')

      if (oldVersion >= 1) {
        return
      }

      const events = db.createObjectStore('events', {
        keyPath: ['ownerId', 'actionPostId', 'peerId'],
      })

      events.createIndex('period', ['ownerId', 'occurredAtMs'])
      events.createIndex('time', 'occurredAtMs')
      events.createIndex('peer', ['ownerId', 'peerId'])
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      db.createObjectStore('runs', { keyPath: ['ownerId', 'runId', 'source'] })
    },
  })
}

/**
 * Reuse the connection across source tabs.
 */
let connection: ReturnType<typeof openCircleDatabase> | undefined

/**
 * @returns The local database, retrying after a failed open.
 */
async function getCircleDatabase() {
  try {
    return await (connection ??= openCircleDatabase())
  } catch (error) {
    connection = undefined

    throw error
  }
}

/**
 * @param ownerId - Prefix common to every store.
 * @returns Composite key range covering only that account.
 */
function ownerRange(ownerId: string) {
  return IDBKeyRange.bound([ownerId], [ownerId, []])
}

/**
 * @param ownerId - Account about to start another portrait lookup.
 * @returns Earlier tabs still awaiting verified cleanup.
 */
export async function readAvatarTabs(ownerId: string) {
  return (await getCircleDatabase()).getAll('avatarTabs', ownerRange(ownerId))
}

/**
 * Read the outstanding cleanup work before deleting this account's checkpoints.
 * @param ownerId - Account being cleared.
 * @returns Temporary timeline and portrait documents still awaiting verification.
 */
export async function readPendingCircleTabs(ownerId: string) {
  const db = await getCircleDatabase()
  const range = ownerRange(ownerId)
  const [runs, portraits] = await Promise.all([
    db.getAll('runs', range),
    db.getAll('avatarTabs', range),
  ])
  const pending = portraits.map(({ tabId, url }) => ({
    tabId,
    url,
  }))

  for (const { cleanupPending, tabId, url } of runs) {
    if (cleanupPending && tabId !== undefined) {
      pending.push({ tabId, url })
    }
  }

  return pending
}

/**
 * Remember a temporary portrait tab until cleanup or user takeover.
 * @param ownerId - Owner of the serialized scan.
 * @param tab - Exact temporary document, including its random scan marker.
 */
export async function saveAvatarTab(
  ownerId: string,
  tab: CircleDatabaseSchema['avatarTabs']['value'],
) {
  const db = await getCircleDatabase()

  await db.add('avatarTabs', { ...tab, createdAtMs: Date.now() }, [
    ownerId,
    tab.tabId,
    tab.url,
  ])
}

/**
 * Remove only the verified document, even if a later session reused its tab ID.
 * @param ownerId - Owner of the scan.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Original URL including the scan marker.
 */
export async function removeAvatarTab(
  ownerId: string,
  tabId: number,
  url: string,
) {
  const db = await getCircleDatabase()

  await db.delete('avatarTabs', [ownerId, tabId, url])
}

/**
 * Remove all local data belonging to one account.
 * @param ownerId - Verified account prefix.
 */
export async function clearCircleAccount(ownerId: string) {
  const db = await getCircleDatabase()
  const tx = db.transaction(
    ['events', 'profiles', 'runs', 'avatarTabs'],
    'readwrite',
  )
  const range = ownerRange(ownerId)

  await Promise.all([
    tx.objectStore('events').delete(range),
    tx.objectStore('profiles').delete(range),
    tx.objectStore('runs').delete(range),
    tx.objectStore('avatarTabs').delete(ownerId),
    tx.objectStore('avatarTabs').delete(range),
    tx.done,
  ])
}

/**
 * Wait for transaction completion and preserve the original request failure.
 * @param tx - Transaction owning every request in the operation.
 * @param operation - Reads or writes that must finish together.
 * @returns The operation result after a successful commit.
 */
async function runCircleTransaction<T>(
  tx: Pick<IDBPTransaction, 'abort' | 'done'>,
  operation: () => Promise<T>,
) {
  try {
    const result = await operation()

    await tx.done

    return result
  } catch (error) {
    // Synchronous failures may leave earlier writes pending.
    try {
      tx.abort()
    } catch {
      // A failed request may already have aborted the transaction.
    }

    await tx.done.catch(() => undefined)

    throw error
  }
}

/**
 * Remove expired data and mark unfinished scans as interrupted.
 * @returns Interrupted sources and pending timeline or portrait tabs for startup cleanup.
 */
export async function recoverCircleRuns() {
  const db = await getCircleDatabase()
  const tx = db.transaction(
    ['events', 'profiles', 'runs', 'avatarTabs'],
    'readwrite',
  )

  return runCircleTransaction(tx, async () => {
    const events = tx.objectStore('events')
    const profiles = tx.objectStore('profiles')
    const runs = tx.objectStore('runs')
    const avatarTabs = tx.objectStore('avatarTabs')
    const cutoff = Date.now() - RETENTION_MS
    const pending: (
      | CircleSourceRun
      | {
          tabId: number
          url: string
          avatarOwnerId: string
          /**
           * Omitted for portrait tabs that have never failed startup cleanup.
           */
          cleanupAttempts?: number
        }
    )[] = []

    // Array keys sort after strings. Scan backwards so migrated rows are not visited twice.
    for await (const cursor of avatarTabs.iterate(null, 'prev')) {
      const {
        tabId,
        url,
        createdAtMs = Date.now(),
        cleanupAttempts,
      } = cursor.value

      if (createdAtMs < cutoff) {
        await cursor.delete()
        continue
      }

      const key = cursor.key
      const ownerId = typeof key === 'string' ? key : key[0]

      if (typeof key === 'string') {
        await avatarTabs.put({ ...cursor.value, createdAtMs }, [
          ownerId,
          tabId,
          url,
        ])
        await cursor.delete()
      }

      pending.push({
        tabId,
        url,
        avatarOwnerId: ownerId,
        ...(cleanupAttempts ? { cleanupAttempts } : {}),
      })
    }

    // Only peers touched by expiry can become orphaned. Avoid scanning the
    // entire directory each time a Manifest V3 worker wakes up.
    const expired = new Map<string, Set<string>>()

    for await (const cursor of events
      .index('time')
      .iterate(IDBKeyRange.upperBound(cutoff, true))) {
      const { ownerId: owner, peerId } = cursor.value
      const peers = expired.get(owner) ?? new Set<string>()

      peers.add(peerId)
      expired.set(owner, peers)
      await cursor.delete()
    }

    for (const [owner, peers] of expired) {
      if (!(await events.count(ownerRange(owner)))) {
        await profiles.delete(ownerRange(owner))
        continue
      }

      for (const peer of peers) {
        if (!(await events.index('peer').count([owner, peer]))) {
          await profiles.delete([owner, peer])
        }
      }
    }

    for await (const cursor of runs.iterate()) {
      const run = cursor.value

      if (run.updatedAtMs < cutoff) {
        await cursor.delete()
      } else if (run.status === 'running') {
        // Older workers did not record cleanup separately from the running state.
        run.status = 'interrupted'
        run.cleanupPending = run.tabId !== undefined
        await cursor.update(run)
        pending.push(run)
      } else if (run.cleanupPending) {
        pending.push(run)
      }
    }

    // Persisted counts keep stalled tabs from monopolizing successive worker starts.
    return pending.sort(
      (a, b) => (a.cleanupAttempts ?? 0) - (b.cleanupAttempts ?? 0),
    )
  })
}

/**
 * Defer an unverified tab without changing its retention date or scan result.
 * @param run - Pending timeline or portrait checkpoint from startup recovery.
 */
export async function deferCircleTabCleanup(
  run: Awaited<ReturnType<typeof recoverCircleRuns>>[number],
) {
  const db = await getCircleDatabase()
  const cleanupAttempts = (run.cleanupAttempts ?? 0) + 1

  if ('avatarOwnerId' in run) {
    const tx = db.transaction('avatarTabs', 'readwrite')
    const key: [string, number, string] = [
      run.avatarOwnerId,
      run.tabId,
      run.url,
    ]

    await runCircleTransaction(tx, async () => {
      const tab = await tx.store.get(key)

      if (tab) {
        await tx.store.put({ ...tab, cleanupAttempts }, key)
      }
    })
  } else {
    await db.put('runs', { ...run, cleanupAttempts })
  }
}
/**
 * Merge duplicate observations inside the same transaction as progress.
 * @param run - Trusted tab binding and updated counters.
 * @param page - Validated page, omitted for status-only checkpoints.
 */
export async function saveCircle(
  run: CircleSourceRun,
  page?: CircleCapturePage,
) {
  const db = await getCircleDatabase()
  const tx = db.transaction(['events', 'profiles', 'runs'], 'readwrite')
  const events = tx.objectStore('events')
  const profiles = tx.objectStore('profiles')
  const { ownerId, source } = run
  const cutoff = Date.now() - RETENTION_MS

  await runCircleTransaction(tx, async () => {
    const peers = new Set<string>()
    const eventByKey = new Map<string, CircleCapturePage['events'][number]>()
    const profileById = new Map<string, CircleCapturePage['profiles'][number]>()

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

    // Distinct keys can read concurrently. Keep all writes and the checkpoint in this transaction.
    await Promise.all([
      ...Array.from(eventByKey.values(), async event => {
        const old = await events.get([
          ownerId,
          event.actionPostId,
          event.peerId,
        ])
        const preferred =
          old
          && CIRCLE_INTERACTION_KINDS.indexOf(old.kind)
            <= CIRCLE_INTERACTION_KINDS.indexOf(event.kind)
            ? old
            : event

        await events.put({
          ...preferred,
          ownerId,
          sources: [...new Set([...(old?.sources ?? []), source])],
        })
      }),
      ...Array.from(profileById.values(), async profile => {
        const old = await profiles.get([ownerId, profile.userId])

        if (old && old.updatedAtMs > run.updatedAtMs) {
          return
        }

        await profiles.put({
          ownerId,
          userId: profile.userId,
          updatedAtMs: run.updatedAtMs,
          handle: profile.handle ?? old?.handle,
          avatarUrl: profile.avatarUrl ?? old?.avatarUrl,
        })
      }),
    ])
    await tx.objectStore('runs').put(run)
  })
}
/**
 * Fill a missing portrait without creating a participant or changing counts.
 * @param ownerId - Account whose scan requested the lookup.
 * @param profile - Verified response for the requested participant.
 */
export async function saveCircleAvatar(
  ownerId: string,
  profile: CircleCapturePage['profiles'][number],
) {
  const tx = (await getCircleDatabase()).transaction('profiles', 'readwrite')

  await runCircleTransaction(tx, async () => {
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
  })
}

/**
 * @param query - Calendar bounds and optional ranking filters.
 * @returns Local totals, profiles and latest coverage per source.
 */
export async function readCircle(query: CircleQuery) {
  const db = await getCircleDatabase()
  const { ownerId, range } = query
  const tx = db.transaction(['events', 'runs', 'profiles'])

  return runCircleTransaction(tx, async () => {
    const start = Math.max(range.startMs, Date.now() - RETENTION_MS)
    const rows =
      start >= range.endMs
        ? []
        : await tx
            .objectStore('events')
            .index('period')
            .getAll(
              IDBKeyRange.bound(
                [ownerId, start],
                [ownerId, range.endMs],
                false,
                true,
              ),
            )
    const result = aggregateInteractions(rows, query)
    const runs = await tx.objectStore('runs').getAll(ownerRange(ownerId))
    const profiles = tx.objectStore('profiles')
    const owner = await profiles.get([ownerId, ownerId])
    const ranking = await Promise.all(
      result.ranking.map(async peer => ({
        ...peer,
        profile: await profiles.get([ownerId, peer.peerId]),
      })),
    )

    return {
      ...result,
      ranking,
      owner,
      runs: [
        ...new Map(
          runs
            .sort((a, b) => a.updatedAtMs - b.updatedAtMs)
            .map(run => [run.source, run]),
        ).values(),
      ],
    }
  })
}

/**
 * @returns Latest known handles for offline use, including empty scans.
 */
export async function readCircleAccounts() {
  const runs = await (await getCircleDatabase()).getAll('runs')
  const accounts = new Map<string, string>()

  for (const run of runs.sort((a, b) => a.updatedAtMs - b.updatedAtMs)) {
    if (run.ownerHandle) {
      accounts.set(run.ownerId, run.ownerHandle)
    }
  }

  return accounts
}
