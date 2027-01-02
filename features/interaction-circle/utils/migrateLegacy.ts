import { openDB, unwrap } from 'idb'
import { mergeInteraction } from './aggregate'
import { runCircleTransaction } from './transactions'
import type { IDBPDatabase } from 'idb'
import type {
  CircleDatabaseSchema,
  getRankingKey,
  toStoredRun,
} from './database'

/**
 * Database used by the first two interaction circle schemas.
 */
const LEGACY_DATABASE = 'x-toolkit-interaction-circle'

/**
 * Bound outstanding requests and make progress durable across worker restarts.
 */
const MIGRATION_BATCH_SIZE = 512

/**
 * Bound the commit and cleanup tail when most profile keys are new.
 * Replayed batches with few writes can use the full event batch size.
 */
const PROFILE_MIGRATION_BATCH_SIZE = 256

/**
 * Keep a smaller first batch for a retry when slow bulk access timed out.
 */
let retryBatchSize = MIGRATION_BATCH_SIZE

/**
 * A normalized portrait checkpoint including its original retention timestamp.
 */
type AvatarCheckpoint = CircleDatabaseSchema['avatarTabs']['value']

/**
 * Preserve completed cleanup attempts without extending the original retention window.
 * @param old - Previously merged or already committed checkpoint.
 * @param row - Older schemas can omit the timestamp and stable peer ID.
 * @returns A checkpoint safe to merge again after an interrupted commit.
 */
function mergeAvatarCheckpoint(
  old: AvatarCheckpoint | undefined,
  row: AvatarCheckpoint,
) {
  return {
    ...row,
    ...old,
    peerId: old?.peerId ?? row.peerId,
    createdAtMs: Math.min(
      old?.createdAtMs ?? Infinity,
      row.createdAtMs ?? Date.now(),
    ),
    cleanupAttempts:
      Math.max(old?.cleanupAttempts ?? 0, row.cleanupAttempts ?? 0)
      || undefined,
  }
}

/**
 * Keep the first row on ties, matching the conditional destination write.
 * @template T - A versioned profile or source checkpoint.
 * @param rows - Legacy records in primary key order.
 * @param identify - Destination compound key.
 * @returns One winner per destination.
 */
function selectLatest<T extends { updatedAtMs: number }>(
  rows: T[],
  identify: (row: T) => string[],
) {
  const winners = new Map<string, T>()

  for (const row of rows) {
    const key = JSON.stringify(identify(row))
    const old = winners.get(key)

    if (!old || old.updatedAtMs < row.updatedAtMs) {
      winners.set(key, row)
    }
  }

  return Array.from(winners.values())
}

/**
 * @param rows - Aliases from stores without the canonical event key.
 * @returns A single insert per unique identity, including all reported sources.
 */
function mergeEvents(rows: CircleDatabaseSchema['ranking']['value'][]) {
  const events = new Map<string, CircleDatabaseSchema['ranking']['value']>()

  for (const row of rows) {
    const key = JSON.stringify([row.ownerId, row.peerId, row.actionPostId])

    events.set(key, mergeInteraction(events.get(key), row))
  }

  return events.values()
}

/**
 * Move the previous worker's data before admitting any reads or clears.
 * @param db - New database, possibly containing results of an interrupted migration.
 * @param rankingKey - Current key encoder.
 * @param storedRun - Populate the sparse recovery index.
 * @param signal - Cancel transactions and prevent late work after a connection timeout.
 * @param progress - Extend the deadline only after completing a migration step.
 */
export async function migrateLegacyCircle(
  db: IDBPDatabase<CircleDatabaseSchema>,
  rankingKey: typeof getRankingKey,
  storedRun: typeof toStoredRun,
  signal: AbortSignal,
  progress: () => void,
) {
  if (
    indexedDB.databases
    && !(await indexedDB.databases()).some(
      entry => entry.name === LEGACY_DATABASE,
    )
  ) {
    return
  }

  signal.throwIfAborted()
  progress()
  let absent = false
  const legacy = await openDB(LEGACY_DATABASE, undefined, {
    upgrade(_, version, __, tx) {
      if (!version) {
        absent = true
        tx.abort()
      }
    },
  }).catch((error: unknown) => {
    if (!absent) {
      throw error
    }
  })

  if (!legacy) {
    return
  }

  // A stalled completion event can outlive the caller and its connection.
  let limit = retryBatchSize
  // Only the abort event may shrink the next batch. A late completion
  // must preserve the size selected by a newer connection.
  const onAbort = () => {
    retryBatchSize = Math.max(1, Math.floor(limit / 2))
    legacy.close()
  }

  signal.addEventListener('abort', onAbort, { once: true })

  try {
    signal.throwIfAborted()
    progress()

    if (legacy.version > 2) {
      return
    }

    for (const name of ['events', 'profiles', 'runs', 'avatarTabs'] as const) {
      if (!legacy.objectStoreNames.contains(name)) {
        continue
      }

      const target = name === 'events' ? 'ranking' : name
      let batchLimit =
        name === 'profiles'
          ? PROFILE_MIGRATION_BATCH_SIZE
          : MIGRATION_BATCH_SIZE

      limit = Math.min(limit, batchLimit)

      let averageRowMs = 0
      // Read at most one following page while the preceding target commits.
      // Its exclusive lower bound stays valid until cleanup completes.
      const readPage = async (count: number, range?: IDBKeyRange) => {
        signal.throwIfAborted()
        const source = legacy.transaction(name)

        unwrap(source).addEventListener('success', progress, true)
        // Inline compound keys are already present in the cloned rows. Only
        // reconstruct the two deletion bounds for the known legacy layouts.
        const path = source.store.keyPath
        const inline =
          Array.isArray(path)
          && path[0] === 'ownerId'
          && ((name === 'events'
            && path.length === 3
            && path[1] === 'actionPostId'
            && path[2] === 'peerId')
            || (name === 'profiles'
              && path.length === 2
              && path[1] === 'userId'))
        const [storedKeys, values] = await runCircleTransaction(
          source,
          () =>
            Promise.all([
              inline ? undefined : source.store.getAllKeys(range, count),
              source.store.getAll(range, count),
            ]),
          signal,
        )

        return {
          storedKeys,
          values,
          inline,
          count,
        }
      }
      let page = await readPage(limit)

      for (;;) {
        const started = performance.now()
        const { storedKeys, values, inline, count } = page
        let pending: Promise<typeof page> | undefined
        let skipped = 0

        signal.throwIfAborted()
        progress()

        if (!values.length) {
          break
        }

        const keys =
          storedKeys
          ?? [values[0], values.at(-1)].map(row =>
            name === 'profiles'
              ? [row.ownerId, row.userId]
              : [row.ownerId, row.actionPostId, row.peerId],
          )
        const bounds = IDBKeyRange.bound(keys[0]!, keys.at(-1)!)
        const tx = db.transaction(
          target === 'avatarTabs' ? [target, 'releasedTabs'] : [target],
          'readwrite',
        )

        // Capture non-bubbling requests, including recoverable collisions.
        // Completion of the whole transaction is still required before deletion.
        unwrap(tx).addEventListener('success', progress, true)
        unwrap(tx).addEventListener('error', progress, true)

        const write = async () => {
          if (target === 'ranking') {
            const store = unwrap(tx.objectStore(target))
            const index = store.index('identity')

            // Most upgrades target an empty store. Only collisions need an index lookup.
            for (const row of inline ? values : mergeEvents(values)) {
              const insert = store.add(row, rankingKey(row))

              insert.addEventListener('error', event => {
                if (insert.error?.name !== 'ConstraintError') {
                  return
                }

                event.preventDefault()
                event.stopPropagation()
                const lookup = index.get([
                  row.ownerId,
                  row.peerId,
                  row.actionPostId,
                ])

                lookup.onsuccess = () => {
                  const old = lookup.result

                  if (!old) {
                    tx.abort()

                    return
                  }

                  const merged = mergeInteraction(old, row)

                  if (merged === old) {
                    return
                  }

                  const previous = rankingKey(old)
                  const next = rankingKey(merged)

                  if (previous !== next) {
                    store.delete(previous)
                  }

                  store.put(merged, next)
                }
              })
            }

            return
          }

          if (target === 'avatarTabs') {
            const store = tx.objectStore(target)

            // Collapse legacy string and compound aliases before queuing independent reads.
            const unique = new Map<
              string,
              {
                id: CircleDatabaseSchema['avatarTabs']['key']
                row: AvatarCheckpoint
              }
            >()

            for (const [i, key] of keys.entries()) {
              const ownerId = Array.isArray(key) ? key[0] : key

              if (typeof ownerId !== 'string') {
                throw new TypeError('Invalid avatar owner')
              }

              const row = values[i]
              const id: [string, number, string] = [ownerId, row.tabId, row.url]

              const alias = JSON.stringify(id)

              unique.set(alias, {
                id,
                row: mergeAvatarCheckpoint(unique.get(alias)?.row, row),
              })
            }

            const released = tx.objectStore('releasedTabs')

            await Promise.all(
              Array.from(unique.values(), async ({ id, row }) => {
                const [protectedTab, old] = await Promise.all([
                  released.get(id),
                  store.get(id),
                ])

                if (!protectedTab) {
                  await store.put(mergeAvatarCheckpoint(old, row), id)
                }
              }),
            )

            return
          }

          if (target === 'profiles') {
            const profiles = tx.objectStore('profiles')
            const store = unwrap(profiles)
            // Both stores use [ownerId, userId] in lexical order. Read at
            // most one batch even when unrelated destination keys interleave.
            // An external primary key may alias the same destination multiple
            // times. Queue a single lookup per target so an older callback
            // cannot overwrite a newer row before the batch commits.
            const batch = inline
              ? values
              : selectLatest<CircleDatabaseSchema['profiles']['value']>(
                  values,
                  row => [row.ownerId, row.userId],
                )

            const existing = inline
              ? await profiles.getAll(bounds, values.length)
              : []

            // The destination range is empty under this write lock.
            if (inline && !existing.length) {
              for (const row of batch) {
                store.add(row)
              }

              return
            }

            let i = 0

            for (const row of batch) {
              while (i < existing.length) {
                const old = existing[i]!

                if (
                  old.ownerId > row.ownerId
                  || (old.ownerId === row.ownerId && old.userId >= row.userId)
                ) {
                  break
                }

                i++
              }

              const old = existing[i]

              if (!inline || (!old && existing.length === values.length)) {
                // For an unknown layout or truncated range, check uncovered keys
                // in the same write transaction before replacing any row.
                const lookup = store.get([row.ownerId, row.userId])

                lookup.onsuccess = () => {
                  if (
                    !lookup.result
                    || lookup.result.updatedAtMs < row.updatedAtMs
                  ) {
                    store.put(row)
                  }
                }
              } else if (
                !old
                || old.ownerId !== row.ownerId
                || old.userId !== row.userId
                || old.updatedAtMs < row.updatedAtMs
              ) {
                store.put(row)
              } else {
                skipped++
              }
            }

            return
          }

          const store = tx.objectStore('runs')
          const runs = selectLatest<CircleDatabaseSchema['runs']['value']>(
            values,
            row => [row.ownerId, row.runId, row.source],
          )

          await Promise.all(
            runs.map(async row => {
              const old = await store.get([row.ownerId, row.runId, row.source])

              if (!old || old.updatedAtMs < row.updatedAtMs) {
                await store.put(storedRun(row))
              }
            }),
          )
        }

        await runCircleTransaction(
          tx,
          async () => {
            await write()

            if (values.length < count) {
              return
            }

            if (name === 'profiles') {
              // Only exact matches that avoided writes justify a larger replay.
              batchLimit =
                skipped * 4 >= count * 3
                  ? MIGRATION_BATCH_SIZE
                  : PROFILE_MIGRATION_BATCH_SIZE
            }

            // Target a short profile commit and allow extra time for event indexes.
            // Scale by measured cost per row, limiting size changes to a factor of two.
            const budget = name === 'profiles' ? 18 : 40
            const factor = averageRowMs
              ? Math.min(2, Math.max(0.5, budget / (averageRowMs * count)))
              : 2

            limit = Math.min(
              batchLimit,
              Math.max(1, Math.round(count * factor)),
            )
            pending = readPage(
              limit,
              IDBKeyRange.lowerBound(bounds.upper, true),
            )
            // Observe errors even if the current commit fails before the handoff.
            pending.catch(() => undefined)
          },
          signal,
        )
        signal.throwIfAborted()
        progress()
        // A crash between commits repeats the merge. Never remove uncommitted data.
        const cleanup = legacy.transaction(name, 'readwrite')

        await runCircleTransaction(
          cleanup,
          () => cleanup.store.delete(bounds),
          signal,
        )
        signal.throwIfAborted()
        progress()

        if (!pending) {
          break
        }

        page = await pending
        const elapsed = Math.max(1, performance.now() - started) / count

        // Give the most recent durable page one quarter of the weight.
        averageRowMs = averageRowMs
          ? averageRowMs * 0.75 + elapsed * 0.25
          : elapsed
      }
    }

    retryBatchSize = MIGRATION_BATCH_SIZE
  } finally {
    signal.removeEventListener('abort', onAbort)
    legacy.close()
  }
}
