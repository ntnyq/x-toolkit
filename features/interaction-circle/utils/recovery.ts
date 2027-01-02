import { getCircleDatabase, toStoredRun } from './database'
import {
  ownerRange,
  RETENTION_MS,
  runCircleTransaction,
  withCircleDeadline,
} from './transactions'
import type { CircleSourceRun } from './database'

/**
 * Numeric position in the interrupted status queue, shared with extension storage.
 */
export const STATUS_OFFSET_KEY = 'circleStatusOffset'
/**
 * Opaque position in the independent document verification queue.
 */
export const CIRCLE_CLEANUP_TAB_KEY = 'circleCleanupNextTab'

/**
 * Commit small batches so a worker shutdown only rolls back the current batch.
 */
const EXPIRY_BATCH_SIZE = 16

/**
 * Reserve multiple independent attempts inside the one-second fallback window.
 */
const STATUS_RETRY_TIMEOUT_MS = 200

/**
 * Remove expired records without holding the startup transaction open.
 * Each ranking batch also retires profiles that lose their last event.
 */
export async function expireCircleData() {
  const db = await getCircleDatabase()
  const cutoff = Date.now() - RETENTION_MS
  const range = IDBKeyRange.upperBound(cutoff, true)

  for (;;) {
    const tx = db.transaction('runs', 'readwrite')
    const full = await runCircleTransaction(tx, async () => {
      let count = 0

      for await (const cursor of tx.store.index('updated').iterate(range)) {
        await cursor.delete()

        if (++count === EXPIRY_BATCH_SIZE) {
          return true
        }
      }

      return false
    })

    if (!full) {
      break
    }
  }

  for (;;) {
    const tx = db.transaction(['ranking', 'profiles'], 'readwrite')
    const full = await runCircleTransaction(tx, async () => {
      const events = tx.objectStore('ranking')
      const profiles = tx.objectStore('profiles')
      const keys = await events
        .index('time')
        .getAllKeys(range, EXPIRY_BATCH_SIZE)
      // Only peers touched by expiry can become orphaned. Avoid scanning the
      // entire directory each time a Manifest V3 worker wakes up.
      const expired = new Map<string, Set<string>>()

      for (const key of keys) {
        // Binary timestamps may contain colons. Read the decimal suffix from the right.
        const owner = key.slice(0, key.indexOf(':'))
        const actionSeparator = key.lastIndexOf(':')
        const peerId = key.slice(
          key.lastIndexOf(':', actionSeparator - 1) + 1,
          actionSeparator,
        )
        const peers = expired.get(owner) ?? new Set<string>()

        peers.add(peerId)
        expired.set(owner, peers)
      }

      // Queue all deletes before checking the remaining identity index entries.
      await Promise.all(keys.map(key => events.delete(key)))

      for (const [owner, peers] of expired) {
        if (!(await events.index('identity').getKey(ownerRange(owner)))) {
          await profiles.delete(ownerRange(owner))
          continue
        }

        await Promise.all(
          Array.from(peers, async peer => {
            if (
              !(await events
                .index('identity')
                .getKey(IDBKeyRange.bound([owner, peer], [owner, peer, []])))
            ) {
              await profiles.delete([owner, peer])
            }
          }),
        )
      }

      return keys.length === EXPIRY_BATCH_SIZE
    })

    if (!full) {
      break
    }
  }

  // Portrait checkpoints use a composite primary key without a time index.
  let after: IDBKeyRange | undefined

  do {
    const tx = db.transaction('avatarTabs', 'readwrite')

    after = await runCircleTransaction(tx, async () => {
      let count = 0

      for await (const cursor of tx.store.iterate(after)) {
        if (cursor.value.createdAtMs < cutoff) {
          await cursor.delete()
        }

        if (++count === EXPIRY_BATCH_SIZE) {
          return IDBKeyRange.lowerBound(cursor.key, true)
        }
      }

      return undefined
    })
  } while (after)
}

/**
 * Separate the startup snapshot from maintenance that may span worker lifetimes.
 */
export interface CircleMaintenance {
  /**
   * Ready for commands even if a subsequent status read fails.
   */
  connected?: boolean
  /**
   * Verified recovery snapshot available even if status writes time out.
   */
  pending?: Awaited<ReturnType<typeof recoverCircleRuns>>
  /**
   * Exclude uncommitted timeline updates from cleanup if a batch fails.
   */
  deferred?: Set<CircleSourceRun>
  /**
   * Resume after the stalled position in the remaining status queue.
   */
  readOffset?: (length: number) => Promise<number>
  /**
   * Index to persist if the current transaction exhausts the startup budget.
   */
  nextOffset?: number
  /**
   * Make progress on independent checkpoints if neither cursor replica commits.
   */
  resume?: (deadline: AbortSignal) => Promise<void>
  /**
   * Keep release backups until expired checkpoints have actually been removed.
   */
  expired: { tabId: number; url: string }[]
  /**
   * Retire only releases observed in the startup transaction.
   */
  retire?: () => Promise<void>
}

/**
 * Mark unfinished scans as interrupted and collect live checkpoints.
 * @param signal - Startup deadline for the snapshot and status writes.
 * @param maintenance - Collect deferred work so startup can verify active documents first.
 * @returns Interrupted sources and pending timeline or portrait tabs for startup cleanup.
 */
export async function recoverCircleRuns(
  signal?: AbortSignal,
  maintenance?: CircleMaintenance,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  // Optional scheduling hints must never abort the checkpoint snapshot.
  const tx = db.transaction(['runs', 'avatarTabs', 'releasedTabs'])
  const [guards, keys, portraits, timelines] = await runCircleTransaction(
    tx,
    () =>
      Promise.all([
        tx.objectStore('releasedTabs').getAllKeys(),
        tx.objectStore('avatarTabs').getAllKeys(),
        tx.objectStore('avatarTabs').getAll(),
        tx.objectStore('runs').index('recovery').getAll(),
      ]),
    signal,
  )
  const released = new Set(guards.map(key => JSON.stringify(key)))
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

  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index]!
    const { tabId, url, createdAtMs, cleanupAttempts } = portraits[index]!

    if (released.has(JSON.stringify(key))) {
      continue
    }

    if (createdAtMs < cutoff) {
      maintenance?.expired.push({ tabId, url })
      continue
    }

    const [ownerId] = key

    pending.push({
      tabId,
      url,
      avatarOwnerId: ownerId,
      ...(cleanupAttempts ? { cleanupAttempts } : {}),
    })
  }

  const changed: CircleSourceRun[] = []

  for (const run of timelines) {
    if (run.updatedAtMs < cutoff) {
      if (run.tabId !== undefined) {
        maintenance?.expired.push({ tabId: run.tabId, url: run.url })
      }

      continue
    }

    const surrendered = released.has(
      JSON.stringify([run.ownerId, run.tabId, run.url]),
    )

    if (run.status === 'running' || surrendered) {
      if (run.status === 'running') {
        run.status = 'interrupted'
      }

      run.cleanupPending = !surrendered && run.tabId !== undefined

      if (surrendered) {
        run.cleanupAttempts = undefined
      }

      changed.push(run)
    }

    if (!surrendered) {
      pending.push(run)
    }
  }

  // Publish only after filtering every release and expiry. Cleanup can
  // proceed independently if a later status transaction fails.
  pending.sort((a, b) => (a.cleanupAttempts ?? 0) - (b.cleanupAttempts ?? 0))

  if (maintenance) {
    maintenance.pending = pending
    maintenance.deferred = new Set(changed)
  }

  // Commit status changes before allowing queries. Completed batches leave
  // the running state even if the worker stops before later batches finish.
  // Start with one durable update under a startup deadline. Use measured
  // throughput to target at most half a second of work per subsequent batch.
  const start =
    changed.length > 1
      ? ((await maintenance?.readOffset?.(changed.length)) ?? 0)
        % changed.length
      : 0

  if (start) {
    const prefix = changed.splice(0, start)

    for (const run of prefix) {
      changed.push(run)
    }
  }

  async function commitStatuses(
    updates: CircleSourceRun[],
    deadline?: AbortSignal,
  ) {
    deadline?.throwIfAborted()
    const batch = db.transaction('runs', 'readwrite')

    await runCircleTransaction(
      batch,
      async () => {
        await Promise.all(
          updates.map(async run => {
            const key: [string, string, CircleSourceRun['source']] = [
              run.ownerId,
              run.runId,
              run.source,
            ]
            const current = await batch.store.get(key)

            // Do not recreate a cleared checkpoint or re-open a completed visit.
            if (
              current
              && current.tabId === run.tabId
              && current.url === run.url
              && current.updatedAtMs === run.updatedAtMs
              && (current.status === 'running' || current.cleanupPending)
            ) {
              await batch.store.put(toStoredRun(run))
            }
          }),
        )
      },
      deadline,
    )

    for (const run of updates) {
      maintenance?.deferred?.delete(run)
    }
  }

  async function resumeStatuses(stalled: number, deadline: AbortSignal) {
    const owner = changed[stalled]!.ownerId

    // A second slow checkpoint should not consume the entire retry window.
    for (const sameOwner of [false, true]) {
      for (let i = stalled + 1; i < changed.length; i++) {
        deadline.throwIfAborted()
        const run = changed[i]!
        const isSameOwner = run.ownerId === owner

        if (isSameOwner !== sameOwner) {
          continue
        }

        await withCircleDeadline(
          STATUS_RETRY_TIMEOUT_MS,
          attempt => commitStatuses([run], attempt),
          deadline,
        ).catch(() => deadline.throwIfAborted())
      }
    }
  }

  let size = signal ? 1 : EXPIRY_BATCH_SIZE
  let failed = 0

  for (let offset = 0; offset < changed.length;) {
    const started = performance.now()

    signal?.throwIfAborted()
    const updates = changed.slice(offset, offset + size)

    if (maintenance) {
      // Committed rows leave the queue. A timeout must skip at least
      // the leading row even if it was the only request in the batch.
      maintenance.nextOffset = start + failed + 1
      // A failed cursor write must not send every future worker back to
      // the same stalled transaction. Prefer other owners before retrying
      // the unconfirmed tail of this owner's batch.
      maintenance.resume =
        offset + 1 < changed.length
          ? deadline => resumeStatuses(offset, deadline)
          : undefined
    }

    try {
      await commitStatuses(updates, signal)
    } catch (error) {
      if (!maintenance || signal?.aborted) {
        throw error
      }

      // Split a failed batch before deferring a single bad checkpoint.
      // Standalone recovery still propagates the original transaction error.
      if (updates.length === 1) {
        offset++
        failed++
      }

      size = Math.max(1, Math.floor(updates.length / 2))
      continue
    }

    offset += size

    if (signal) {
      const elapsed = Math.max(1, performance.now() - started)

      size = Math.max(
        1,
        Math.min(EXPIRY_BATCH_SIZE, Math.floor((size * 500) / elapsed)),
      )
    }
  }

  if (maintenance) {
    maintenance.resume = undefined
    maintenance.nextOffset = start ? 0 : undefined

    // Release records must survive until their corresponding status commits.
    if (failed) {
      return pending
    }
  }

  // Only physical removal remains. A failed retirement leaves the release
  // guard in place and cannot affect the already published timeline status.
  async function retire() {
    for (let offset = 0; offset < guards.length; offset += EXPIRY_BATCH_SIZE) {
      const batch = db.transaction(['avatarTabs', 'releasedTabs'], 'readwrite')

      await runCircleTransaction(batch, async () => {
        const releases = batch.objectStore('releasedTabs')

        for (const key of guards.slice(offset, offset + EXPIRY_BATCH_SIZE)) {
          if (!(await releases.get(key))) {
            continue
          }

          await batch.objectStore('avatarTabs').delete(key)
          await releases.delete(key)
        }
      })
    }
  }

  if (maintenance) {
    maintenance.retire = retire
  } else {
    await retire()
    await expireCircleData()
  }

  return pending
}

/**
 * Defer an unverified tab without changing its retention date or scan result.
 * @param run - Pending timeline or portrait checkpoint from startup recovery.
 * @param signal - Shared deadline for startup writes.
 */
export async function deferCircleTabCleanup(
  run: Awaited<ReturnType<typeof recoverCircleRuns>>[number],
  signal?: AbortSignal,
) {
  const db = await getCircleDatabase()

  signal?.throwIfAborted()
  const cleanupAttempts = (run.cleanupAttempts ?? 0) + 1

  if ('avatarOwnerId' in run) {
    const tx = db.transaction('avatarTabs', 'readwrite')
    const key: [string, number, string] = [
      run.avatarOwnerId,
      run.tabId,
      run.url,
    ]

    await runCircleTransaction(
      tx,
      async () => {
        const tab = await tx.store.get(key)

        if (tab && tab.cleanupAttempts === run.cleanupAttempts) {
          await tx.store.put({ ...tab, cleanupAttempts }, key)
        }
      },
      signal,
    )
  } else {
    // A delayed retry must never recreate a cleared run or reopen a completed one.
    const tx = db.transaction('runs', 'readwrite')

    await runCircleTransaction(
      tx,
      async () => {
        const current = await tx.store.get([run.ownerId, run.runId, run.source])

        if (
          current?.cleanupPending
          && current.tabId === run.tabId
          && current.url === run.url
          && current.cleanupAttempts === run.cleanupAttempts
        ) {
          await tx.store.put(toStoredRun({ ...current, cleanupAttempts }))
        }
      },
      signal,
    )
  }
}
