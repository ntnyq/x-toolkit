import { unwrap, wrap } from 'idb'
import {
  CIRCLE_INTERACTION_KINDS,
  CIRCLE_SOURCES,
} from '~/schemas/interaction-circle/model'
import {
  decodeRankingTime,
  encodeRankingTime,
  getCircleDatabase,
  getRankingPrefix,
  RANKING_TIME_WIDTH,
} from './database'
import {
  prepareRankingProfiles,
  PROFILE_RESERVE,
  readRankingProfiles,
} from './rankingProfiles'
import { createRankingTable } from './rankingTable'
import { RETENTION_MS, runCircleTransaction } from './transactions'
import type { IDBPTransaction } from 'idb'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { CircleDatabaseSchema } from './database'
import type { createRankingWindow } from './rankingWindow'

/**
 * Limit two outstanding pages to a combined 2048 keys.
 */
const CIRCLE_EVENT_BATCH_SIZE = 1024
/**
 * Bound temporary key strings while capturing a window for a thousand profiles.
 */
const LARGE_RANKING_BATCH_SIZE = 768
/**
 * Bound pending profile requests while keeping the snapshot transaction open.
 */
const CIRCLE_PROFILE_BATCH_SIZE = 64

/**
 * Reduce speculative work after a slow scan while covering one date shift.
 */
const PREFETCH_SCAN_BUDGET_MS = 64

/**
 * Keep ranking pages and metadata in a single consistent snapshot.
 */
type RankingTransaction = IDBPTransaction<
  CircleDatabaseSchema,
  ['ranking', 'runs', 'profiles'],
  'readonly'
>

/**
 * Seek to the newest checkpoint per source, using the primary key to break ties.
 * @param tx - Ranking read transaction.
 * @param ownerId - Verified account whose source coverage is displayed.
 * @returns At most one checkpoint per source.
 */
async function selectLatestRunsBySource(
  tx: RankingTransaction,
  ownerId: string,
) {
  const latest = tx.objectStore('runs').index('latest')
  // Startup maintenance may still be removing older batches.
  const cutoff = Date.now() - RETENTION_MS
  const checkpoints = await Promise.all(
    CIRCLE_SOURCES.map(async source => {
      const cursor = await latest.openCursor(
        IDBKeyRange.bound([ownerId, source, cutoff], [ownerId, source, []]),
        'prev',
      )

      return cursor?.value
    }),
  )

  return checkpoints.filter(run => run !== undefined)
}

/**
 * Probe just the changed edges before reusing a versioned snapshot.
 * @param query - New window with the same account, directions and kinds.
 * @param previous - Window used to compute the cached prefix.
 * @param signal - Cancel all probes when the last subscriber leaves.
 * @returns True if neither edge crosses a stored interaction.
 */
export async function hasSameRankingRange(
  query: CircleQuery,
  previous: CircleQuery['range'],
  signal: AbortSignal,
) {
  const { ownerId, range } = query

  if (range.startMs >= previous.endMs || previous.startMs >= range.endMs) {
    return false
  }

  signal.throwIfAborted()
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking')

  return runCircleTransaction(
    tx,
    async () => {
      const directions = query.direction
        ? [query.direction]
        : (['incoming', 'outgoing'] as const)
      const kinds = new Set(query.kinds ?? CIRCLE_INTERACTION_KINDS)
      const probes: Promise<string | undefined>[] = []

      for (const edge of ['startMs', 'endMs'] as const) {
        if (range[edge] === previous[edge]) {
          continue
        }

        // Descending time puts the exclusive upper time first. A semicolon
        // follows every peer suffix at that millisecond.
        const from = encodeRankingTime(Math.max(range[edge], previous[edge]))
        const to = encodeRankingTime(Math.min(range[edge], previous[edge]))

        for (const direction of directions) {
          for (const kind of kinds) {
            const prefix = getRankingPrefix(ownerId, direction, kind)

            probes.push(
              tx.store.getKey(
                IDBKeyRange.bound(
                  `${prefix + from};`,
                  `${prefix + to};`,
                  true,
                  true,
                ),
              ),
            )
          }
        }
      }

      return (await Promise.all(probes)).every(key => key === undefined)
    },
    signal,
  )
}

/**
 * @param times - Descending event times for one page.
 * @param bound - Exclusive time boundary.
 * @returns First position strictly older than the boundary, including timestamp ties.
 */
function findOlderIndex(
  times: Float64Array | Uint32Array | Uint16Array,
  bound: number,
) {
  let left = 0
  let right = times.length

  while (left < right) {
    const middle = (left + right) >>> 1

    if (times[middle]! >= bound) {
      left = middle + 1
    } else {
      right = middle
    }
  }

  return left
}

/**
 * A bounded set of projected pages, exclusively owned by the current scheduler.
 */
type RankingWindow = ReturnType<typeof createRankingWindow>

/**
 * Accumulate at most two streams of disjoint ranking keys.
 * @param tx - Shared snapshot, omitted only for a fully contained replay.
 * @param query - Account, time interval and optional filters.
 * @param batchSize - Fixed page size, or adaptive paging when omitted.
 * @param signal - Stop both readers at the next page boundary.
 * @param window - Capture a complete scan or replay its overlap in a later query.
 * @returns Aggregation ready for the scheduler's final candidate limit.
 */
async function scanRanking(
  tx: RankingTransaction | undefined,
  query: CircleQuery,
  batchSize: number | undefined,
  signal?: AbortSignal,
  window?: RankingWindow,
) {
  const { ownerId, range } = query
  const start = Math.max(range.startMs, Date.now() - RETENTION_MS)

  if (start >= range.endMs || query.kinds?.length === 0) {
    window?.discard()

    return createRankingTable(ownerId)
  }

  const aggregation = window?.table ?? createRankingTable(ownerId)

  const store = tx && unwrap(tx.objectStore('ranking'))
  const directions = query.direction
    ? [query.direction]
    : (['incoming', 'outgoing'] as const)
  const kinds = new Set(query.kinds ?? CIRCLE_INTERACTION_KINDS)

  let pageSize =
    window && query.limit === 1000
      ? LARGE_RANKING_BATCH_SIZE
      : CIRCLE_EVENT_BATCH_SIZE
  const replay = window?.pages.size ? window : undefined
  const rebuild = aggregation.beginReplay()
  const from = encodeRankingTime(range.endMs)
  const to = encodeRankingTime(start)

  // Queue edge probes synchronously. Their callbacks run only after every old
  // slice is updated, including removals in other directions and categories.
  const probes: Promise<void>[] = []
  const continuations: {
    span: number
    resume: (split: boolean) => Promise<void>
  }[] = []

  // Keep a page in flight per direction so one range can advance while the other is decoded.
  await Promise.all(
    directions.map(async direction => {
      for (const kind of kinds) {
        const prefix = getRankingPrefix(ownerId, direction, kind)
        // In descending order ';' sorts after every ':' suffix at the same millisecond.
        const lower = `${prefix + from};`
        const upper = `${prefix + to};`

        function consume(keys: string[]) {
          const page = keys.length
            ? window?.capture(
                prefix,
                keys.length,
                decodeRankingTime(keys.at(-1)!, prefix.length),
                decodeRankingTime(keys[0]!, prefix.length),
              )
            : undefined

          aggregation.appendPage(keys, prefix.length, direction, kind, page)

          if (page && keys.length >= 256) {
            window!.compactPage(prefix)
          }
        }

        function readPage(after: string, before: string, size: number) {
          signal?.throwIfAborted()

          return wrap(
            store!.getAllKeys(
              IDBKeyRange.bound(after, before, true, true),
              size,
            ),
          ) as Promise<string[]>
        }

        async function scan(after: string, before: string, split = false) {
          let size = batchSize ?? pageSize
          let pending = readPage(after, before, size)

          for (;;) {
            const keys = await pending

            signal?.throwIfAborted()

            if (keys.length < size) {
              consume(keys)

              return
            }

            const last = keys.at(-1)!

            // A single direction leaves one request slot free. Split only once,
            // after a full page, to avoid extra seeks for sparse or empty ranges.
            if (split) {
              const oldest = decodeRankingTime(last, prefix.length)
              const middle = start + Math.ceil((oldest - start) / 2)

              if (middle > start) {
                // The separator keeps all actions at the midpoint in the newer half.
                const boundary = `${prefix + encodeRankingTime(middle)};`

                consume(keys)
                await Promise.all([
                  scan(last, boundary),
                  scan(boundary, before),
                ])

                return
              }

              split = false
            }

            // Small edge probes grow to a full page only when needed.
            size = batchSize ?? pageSize
            pending = readPage(last, before, size)
            consume(keys)
          }
        }

        // At most sixteen edge probes share the same 2048-key budget as a cold
        // scan. Only full probes need continuation reads, limited to two streams.
        const probe = (
          after: string,
          before: string,
          size = batchSize ?? 128,
        ) => {
          probes.push(
            readPage(after, before, size).then(keys => {
              signal?.throwIfAborted()
              consume(keys)

              if (keys.length === size) {
                const last = keys.at(-1)!
                const span =
                  decodeRankingTime(last, prefix.length)
                  - decodeRankingTime(before, prefix.length)

                continuations.push({
                  span,
                  resume: split => scan(last, before, split),
                })
              }
            }),
          )
        }

        if (!replay) {
          // Probe all streams together for a large projection. Eight bounded
          // requests share the 2048-key budget and avoid serial empty seeks.
          if (
            !batchSize
            && query.limit === 1000
            && !query.direction
            && kinds.size > 1
          ) {
            probe(lower, upper, 256)
          } else {
            await scan(lower, upper, !!query.direction)
          }

          continue
        }

        // Update only the symmetric difference, including disjoint slices of a page.
        for (const page of replay.pages.get(prefix) ?? []) {
          signal?.throwIfAborted()
          const { times, ids, firstSlot, intervalMs } = page
          const boundary = (time: number) => {
            const bound = time - page.base

            if (intervalMs === undefined) {
              return findOlderIndex(times, bound)
            }

            if (bound <= 0) {
              return page.length!
            }

            return intervalMs
              ? Math.max(0, page.length! - Math.ceil(bound / intervalMs))
              : 0
          }
          const begin = boundary(range.endMs)
          const end = boundary(start)
          const change = (left: number, right: number, delta: 1 | -1) => {
            for (let i = left; i < right; i++) {
              aggregation.update(
                firstSlot ? firstSlot + i : ids[i]!,
                page.base
                  + (intervalMs === undefined
                    ? times[i]!
                    : (page.length! - 1 - i) * intervalMs),
                direction,
                kind,
                delta,
              )
            }
          }

          if (rebuild) {
            change(begin, end, 1)
          } else {
            change(page.begin, Math.min(begin, page.end), -1)
            change(Math.max(page.begin, end), page.end, -1)
            change(begin, Math.min(page.begin, end), 1)
            change(Math.max(begin, page.end), end, 1)
          }

          page.begin = begin
          page.end = end
        }

        if (range.endMs > replay.range.endMs) {
          probe(lower, `${prefix + encodeRankingTime(replay.range.endMs)};`)
        }

        if (start < replay.range.startMs) {
          probe(`${prefix + encodeRankingTime(replay.range.startMs)};`, upper)
        }
      }
    }),
  )

  if (probes.length) {
    await Promise.all(probes)

    // Two full streams can each use half of the 2048-key budget. Keep
    // smaller pages for split streams and queues with more pending ranges.
    if (!replay && continuations.length === 2) {
      pageSize = CIRCLE_EVENT_BATCH_SIZE
    }

    // Only split the full initial range. Edge probes have different time bounds.
    continuations.sort((a, b) => b.span - a.span)
    let cursor = 0

    // The faster of two readers picks up the next stream without a barrier.
    async function drain() {
      while (cursor < continuations.length) {
        await continuations[cursor++]!.resume(
          !replay && continuations.length === 1,
        )
      }
    }

    await Promise.all([drain(), drain()])
  }

  // Only a departing latest event needs repair. Descending pages yield the newest match first.
  const dirty = aggregation.dirty

  if (dirty.size && window) {
    for (const pages of window.pages.values()) {
      for (const page of pages) {
        signal?.throwIfAborted()

        if (page.begin === page.end) {
          continue
        }

        const timeAt = (i: number) =>
          page.base
          + (page.intervalMs === undefined
            ? page.times[i]!
            : (page.length! - 1 - i) * page.intervalMs)

        if (
          dirty.size <= 8
          || (page.firstSlot && dirty.size <= page.end - page.begin)
        ) {
          for (const slot of dirty) {
            const i = page.firstSlot
              ? slot - page.firstSlot
              : page.ids.indexOf(slot, page.begin)

            if (i >= page.begin && i < page.end) {
              aggregation.restoreLatest(slot, timeAt(i))
            }
          }
        } else {
          // For broad shifts bound the work to one pass rather than one search per missing peer.
          for (let i = page.begin; i < page.end; i++) {
            const slot = page.firstSlot ? page.firstSlot + i : page.ids[i]!

            if (dirty.has(slot)) {
              aggregation.restoreLatest(slot, timeAt(i))
            }
          }
        }
      }
    }

    // Re-encode only after all streams have contributed their latest time.
    for (const slot of dirty) {
      aggregation.collapseSingle(slot)
    }

    dirty.clear()
  }

  return aggregation
}

/**
 * Capture a bounded older margin for large pictures. Every stream must cover
 * the same time interval. Exclude the final timestamp of a full page because
 * more keys at that millisecond may exist beyond the probe.
 * @param tx - Original ranking transaction.
 * @param query - Visible bounds and stream filters.
 * @param window - Destination with enough room for every probe.
 * @param allowance - Maximum events per stream for this scan cost.
 * @param signal - Cancellation of the last subscriber.
 */
async function captureMargin(
  tx: RankingTransaction,
  query: CircleQuery,
  window: RankingWindow,
  allowance: number,
  signal?: AbortSignal,
) {
  const store = tx.objectStore('ranking')
  const start = query.range.startMs
  // Limit speculative reads to roughly 0.4% of the visible time span.
  const lower = Math.max(
    Date.now() - RETENTION_MS,
    start
      - Math.ceil(
        ((query.range.endMs - start) * allowance) / (256 * PROFILE_RESERVE),
      ),
  )

  if (lower >= start) {
    return
  }

  let covered = lower
  const probes: Promise<{ prefix: string; keys: string[] }>[] = []

  for (const direction of query.direction
    ? [query.direction]
    : (['incoming', 'outgoing'] as const)) {
    for (const kind of new Set(query.kinds ?? CIRCLE_INTERACTION_KINDS)) {
      const prefix = getRankingPrefix(query.ownerId, direction, kind)
      const range = IDBKeyRange.bound(
        `${prefix + encodeRankingTime(start)};`,
        `${prefix + encodeRankingTime(lower)};`,
        true,
        true,
      )

      probes.push(
        store.getAllKeys(range, allowance).then(keys => {
          if (keys.length === allowance) {
            covered = Math.max(
              covered,
              decodeRankingTime(keys.at(-1)!, prefix.length) + 1,
            )
          }

          return {
            prefix,
            keys,
          }
        }),
      )
    }
  }

  const results = await Promise.all(probes)

  signal?.throwIfAborted()
  const table = window.table!

  for (const { prefix, keys } of results) {
    let size = keys.length

    while (
      size
      && decodeRankingTime(keys[size - 1]!, prefix.length) < covered
    ) {
      size--
    }

    if (!size) {
      continue
    }

    const page = window.capture(
      prefix,
      size,
      decodeRankingTime(keys[size - 1]!, prefix.length),
      decodeRankingTime(keys[0]!, prefix.length),
    )

    if (!page) {
      break
    }

    // Keep the margin inactive until a later request crosses the original edge.
    page.end = 0

    for (let i = 0; i < size; i++) {
      page.ids[i] = table.intern(
        keys[i]!,
        prefix.length + RANKING_TIME_WIDTH + 1,
      )
      page.times[i] = decodeRankingTime(keys[i]!, prefix.length) - page.base
    }
  }

  window.publish(table, { startMs: covered, endMs: query.range.endMs }, true)
}

/**
 * Per-read storage limits and scheduler hooks.
 */
interface RankingReadOptions {
  /**
   * Override the event page size for cancellation and pagination diagnostics.
   * @default Adaptive pages of up to 768 keys for large windows and 1024 otherwise.
   */
  batchSize?: number
  /**
   * Exclusive mutable projection for this writer generation.
   */
  window?: RankingWindow
  /**
   * Identify profiles hidden from every subscriber.
   */
  selectSkipped?: (
    peers: readonly { peerId: string }[],
  ) => Set<string> | undefined
  /**
   * Maximum outstanding point requests for missing profiles.
   * @default 192 for a thousand peers, 96 for 500 and 64 otherwise.
   */
  profileBatchSize?: number
  /**
   * Earliest start and earliest end across currently queued overlapping requests.
   */
  getPendingEdges?: () => CircleQuery['range'] | undefined
}

/**
 * @param query - Calendar bounds and optional ranking filters.
 * @param signal - Abort the snapshot transaction when no readers remain.
 * @param getCapacity - Bound heap size before selection and profile reads after exclusions are known.
 * @param options - Storage limits and optional window reuse.
 * @returns Local totals, profiles and latest coverage per source.
 */
export async function readCircle(
  query: CircleQuery,
  signal?: AbortSignal,
  getCapacity?: (candidates?: readonly { peerId: string }[]) => number,
  options: RankingReadOptions = {},
) {
  const {
    window,
    batchSize,
    selectSkipped,
    getPendingEdges,
    profileBatchSize = query.limit === 1000
      ? 192
      : query.limit === 500
        ? 96
        : CIRCLE_PROFILE_BATCH_SIZE,
  } = options

  signal?.throwIfAborted()

  if (!Number.isSafeInteger(profileBatchSize) || profileBatchSize <= 0) {
    throw new RangeError('Invalid profile batch size')
  }

  const { ownerId, range } = query
  const contained =
    !!window?.table
    && range.startMs >= window.range.startMs
    && range.endMs <= window.range.endMs
  const reserve =
    !!window
    && !window.table
    && query.limit === 1000
    && !query.excludedIds?.length
  const started = reserve ? performance.now() : 0

  // Compute exclusions against the visible prefix before attaching any reserve.
  // Keep this result when an otherwise covered request misses a profile.
  async function select(tx?: RankingTransaction) {
    signal?.throwIfAborted()
    const aggregation = await scanRanking(tx, query, batchSize, signal, window)
    const limit = getCapacity?.() ?? query.limit
    const pending = reserve ? getPendingEdges?.() : undefined
    // At most two directions times four interaction kinds can require a margin.
    const extend =
      reserve && limit === 1000 && window!.remaining >= 8 * PROFILE_RESERVE
    // Keep the candidate reserve even when the I/O allowance covers only
    // one shift. Queued readers supply their actual shared boundary below.
    const allowance =
      extend
      && !pending
      && performance.now() - started >= PREFETCH_SCAN_BUDGET_MS
        ? PROFILE_RESERVE / 2
        : PROFILE_RESERVE
    const result = aggregation.finish(
      query,
      extend ? 1000 + PROFILE_RESERVE : getCapacity ? limit : undefined,
      !!window?.pages.size,
    )

    window?.publish(aggregation, range)
    const visible = Math.min(
      result.ranking.length,
      getCapacity?.(result.ranking) ?? limit ?? result.ranking.length,
    )
    // Avoid speculative work for small windows or projections already under memory pressure.
    const extra =
      extend
      && result.participants >= 2048
      && !aggregation.compacted
      && window?.table === aggregation

    result.ranking.length = Math.min(
      result.ranking.length,
      visible + (extra ? allowance : 0),
    )

    const skipped = selectSkipped?.(
      result.ranking.length === visible
        ? result.ranking
        : result.ranking.slice(0, visible),
    )

    if (skipped || visible !== 1000) {
      result.ranking.length = visible
    }

    // With singleton peers an earlier end removes exactly the leading rows
    // at or after that timestamp. Fetch only their replacements for queued
    // requests. No older page is needed when all starts are already covered.
    const margin = extra && (!pending || pending.startMs < range.startMs)

    if (
      extra
      && pending
      && !margin
      && result.totals.total === result.participants
    ) {
      let lost = 0

      while (
        lost < PROFILE_RESERVE
        && lost < visible
        && result.ranking[lost]!.lastMs >= pending.endMs
      ) {
        lost++
      }

      result.ranking.length = Math.min(result.ranking.length, visible + lost)
    }

    const prepared = prepareRankingProfiles(
      result.ranking,
      skipped,
      window?.pages.size ? window.profiles : undefined,
      window?.pages.size ? window.replacements : undefined,
    )

    return {
      prepared,
      result,
      visible,
      skipped,
      extra: margin ? allowance : 0,
    }
  }

  // A missing transaction means every requested profile and checkpoint was
  // validated against the same cached generation immediately before this call.
  async function hydrate(
    selected: Awaited<ReturnType<typeof select>>,
    tx?: RankingTransaction,
  ) {
    const { result, visible, skipped, extra } = selected
    const profiles = tx?.objectStore('profiles')
    const cached = window?.metadata
    const [owner, runs, ranking] = await Promise.all([
      cached ? cached.owner : profiles!.get([ownerId, ownerId]),
      cached
      && (!tx
        || cached.runs.every(
          run => run.updatedAtMs >= Date.now() - RETENTION_MS,
        ))
        ? cached.runs
        : selectLatestRunsBySource(tx!, ownerId),
      readRankingProfiles(
        profiles ? unwrap(profiles) : undefined,
        ownerId,
        selected.prepared,
        profileBatchSize,
        signal,
        skipped,
        window?.pages.size ? window.profiles : undefined,
        window?.pages.size ? window.replacements : undefined,
      ),
      extra ? captureMargin(tx!, query, window!, extra, signal) : undefined,
    ])

    signal?.throwIfAborted()

    if (window?.pages.size && selected.prepared.directoryBytes) {
      window.accountProfiles(selected.prepared.directoryBytes)
    }

    if (window?.pages.size && cached?.runs !== runs) {
      window.metadata = { owner, runs }
    }

    ranking.length = visible

    return {
      ...result,
      ranking,
      owner,
      runs,
    }
  }

  try {
    // A fully covered slice with versioned metadata and profiles needs no IDB
    // transaction. On a profile miss reuse the selection in the read transaction.
    const selected = contained ? await select() : undefined

    if (
      selected
      && window?.metadata
      && window.metadata.runs.every(
        run => run.updatedAtMs >= Date.now() - RETENTION_MS,
      )
      && !selected.prepared.missing.length
    ) {
      return await hydrate(selected)
    }

    const db = await getCircleDatabase()
    const tx = db.transaction(['ranking', 'runs', 'profiles'])

    return await runCircleTransaction(
      tx,
      async () => hydrate(selected ?? (await select(tx)), tx),
      signal,
    )
  } catch (error) {
    window?.discard()

    throw error
  }
}

/**
 * @returns Latest known handles for offline use, including empty scans.
 */
export async function readCircleAccounts() {
  const runs = (await getCircleDatabase()).transaction('runs').store
  const cutoff = Date.now() - RETENTION_MS
  const accounts: [string, string][] = []
  let cursor = await runs.index('account').openKeyCursor(null, 'prev')

  while (cursor) {
    const [ownerId, updatedAtMs, , , handle] = cursor.key

    if (!handle) {
      cursor = await cursor.continue()
      continue
    }

    if (updatedAtMs !== undefined && updatedAtMs >= cutoff) {
      accounts.push([ownerId, handle])
    }

    // A short prefix precedes every remaining checkpoint for this account.
    cursor = await cursor.continue([ownerId])
  }

  return new Map(accounts.reverse())
}
