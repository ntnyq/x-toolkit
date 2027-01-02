import {
  CIRCLE_INTERACTION_KINDS,
  DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
} from '~/schemas/interaction-circle/model'
import { createRankingWindow } from './rankingWindow'
import { hasSameRankingRange } from './readRanking'
import { readCircle } from './repository'
import { RETENTION_MS } from './transactions'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'

/**
 * A completed ranking prefix without page-specific exclusions.
 */
type Snapshot = Awaited<ReturnType<typeof readCircle>>
/**
 * Independent completion for one caller, including older supported Chromium versions.
 */
type QueryReader = ReturnType<typeof createReader>

/**
 * Cover consecutive filter changes without keeping a second participant map.
 */
const REUSE_MS = 5000

/**
 * Bound the retained prefix to the default picture plus a few exclusions.
 */
const MAX_REUSED_PEERS = 256

/**
 * Restrict page retention to scans large enough to fill two default key batches.
 */
const MIN_WINDOW_EVENTS = 2048

/**
 * At most one completed snapshot per background manager.
 */
interface RecentRanking {
  /**
   * Scan generation, owner, time interval, direction and normalized kinds.
   */
  key: string
  /**
   * Versioned filters excluding the time bounds.
   */
  filters: string
  /**
   * Original bounds for checking changed edges without extending expiry.
   */
  range: CircleQuery['range']
  /**
   * Optional projected pages kept only until the original expiry.
   */
  window?: ReturnType<typeof createRankingWindow>
  /**
   * Absolute expiry also checked when worker timers were suspended.
   */
  expires: number
  /**
   * Ranked peers and coverage without the original request, signal or subscriber.
   */
  result?: Snapshot
  /**
   * Bounds that exhausted the projection budget for this revision.
   */
  overflow?: CircleQuery['range']
  /**
   * Excluded peers whose profiles were never requested.
   */
  skipped?: Set<string>
}

/**
 * @param query - Final selection after the common scan.
 * @param requestId - Distinguishes late cancellations from a newer read in the same tab.
 * @returns A subscription that can settle before the shared database read.
 */
function createReader(query: CircleQuery, requestId?: string) {
  let resolve!: (result: Snapshot | undefined) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Snapshot | undefined>((accept, fail) => {
    resolve = accept
    reject = fail
  })

  const excluded = query.excludedIds?.length
    ? new Set(query.excludedIds)
    : undefined
  const limit = query.limit ?? DEFAULT_CIRCLE_PARTICIPANT_LIMIT

  return {
    query,
    excluded,
    limit,
    promise,
    resolve,
    reject,
    requestId,
  }
}

/**
 * @param reader - Subscriber and its independent presentation filters.
 * @param candidates - Sorted prefix already available, if any.
 * @returns The shortest prefix covering this reader, or a safe upper bound before ranking.
 */
function requiredPrefix(
  reader: QueryReader,
  candidates?: readonly { peerId: string }[],
) {
  const { excluded, limit } = reader

  if (!excluded || !candidates) {
    return limit + (excluded?.size ?? 0)
  }

  let required = limit

  // Each excluded candidate extends the prefix by one, including replacements.
  for (let i = 0; i < required && i < candidates.length; i++) {
    if (excluded.has(candidates[i]!.peerId)) {
      required++
    }
  }

  return required
}

/**
 * An active or queued read shared by equivalent requests across pages.
 */
interface QueryJob {
  /**
   * Metadata-only requests may run beside the active event scan.
   */
  metadata: boolean
  /**
   * Exact hits settle in a microtask even while another account is scanning.
   */
  cached?: boolean
  /**
   * Versioned account and interaction filters shared across windows.
   */
  filters: string
  /**
   * Only background queries participate in versioned reuse.
   */
  generation: number
  /**
   * Cancel at the next database batch boundary.
   */
  controller: AbortController
  /**
   * Subscribers receive independent cancellation outcomes.
   */
  readers: Map<string, QueryReader>
}

/**
 * Serialize scans and discard superseded subscriptions.
 * @param read - Snapshot reader, injectable for deterministic concurrency tests.
 * @param getGeneration - The single writer's current revision. Unversioned callers always read storage.
 * @returns Request and cancellation operations scoped to a single worker.
 */
export function createCircleQueryScheduler(
  read?: typeof readCircle,
  getGeneration?: () => number,
) {
  const jobs = new Map<string, QueryJob>()
  const subscriptions = new Map<string, string>()
  const running = new Set<boolean>()
  let active: QueryJob | undefined
  // Only a shared mutable event table requires serialization. Disjoint dates
  // can use separate tables even for the same account and stream filters.
  let activeWindow: RecentRanking['window']
  let projecting = false
  let overtakes = 0
  let recent: RecentRanking | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined

  /**
   * Retire the previous prefix on expiry or before crossing a writer boundary.
   */
  function clearSnapshot() {
    clearTimeout(expiry)
    expiry = undefined
    recent = undefined
  }

  /**
   * Detach just this page. Cancel the underlying scan only after its final reader leaves.
   * @param page - Browser-scoped subscription identity.
   * @param requestId - Optional exact request to release.
   */
  function cancel(page: string, requestId?: string) {
    const key = subscriptions.get(page)

    if (!key) {
      return
    }

    const job = jobs.get(key)

    if (!job || (requestId && job.readers.get(page)?.requestId !== requestId)) {
      return
    }

    subscriptions.delete(page)
    job.readers.get(page)?.resolve(undefined)
    job.readers.delete(page)

    if (!job.readers.size) {
      jobs.delete(key)
      job.controller.abort()
    }
  }

  /**
   * Revalidate the writer revision and both retention cutoffs after the asynchronous index probes.
   * @param cached - Prefix from the last completed database read.
   * @param job - Current subscriber group.
   * @param query - New range with matching filter identity.
   * @returns Whether the same prefix still covers the requested interval.
   */
  async function canReuseRange(
    cached: RecentRanking,
    job: QueryJob,
    query: CircleQuery,
  ) {
    const expires = Math.min(cached.expires, query.range.startMs + RETENTION_MS)

    return (
      !read
      && Date.now() < expires
      && (await hasSameRankingRange(query, cached.range, job.controller.signal))
      && recent === cached
      && job.generation === getGeneration?.()
      && Date.now() < expires
    )
  }

  /**
   * @param cached - Previous projection and overflow state.
   * @param job - Active subscriber group.
   * @param query - Requested bounds.
   * @returns A reusable projection or the first capture for this filter set.
   */
  function getRankingWindow(
    cached: RecentRanking | undefined,
    job: QueryJob,
    query: CircleQuery,
  ) {
    const { range } = query

    if (
      read
      || job.metadata
      || job.generation < 0
      || job.generation !== getGeneration?.()
      || Date.now() >= range.startMs + RETENTION_MS
    ) {
      return
    }

    if (
      cached
      && cached.filters === job.filters
      && Date.now() < cached.expires
    ) {
      const previous = cached.window?.range ?? cached.overflow ?? cached.range

      if (range.endMs > previous.startMs && range.startMs < previous.endMs) {
        if (cached.window?.table) {
          return cached.window
        }

        // Retry after a substantial reduction, a different filter or expiry.
        if (
          cached.overflow
          && range.endMs - range.startMs
            >= (previous.endMs - previous.startMs) * 0.75
        ) {
          return
        }
      } else if (cached.window?.profiles.size) {
        // The profile directory is versioned by account and writer generation, independently of dates.
        const next = createRankingWindow(range)

        next.metadata = cached.window.metadata
        next.accountProfiles(cached.window.directoryBytes)

        for (const [id, profile] of cached.window.profiles) {
          next.profiles.set(id, profile)
        }

        for (const [id, profile] of cached.window.replacements) {
          next.replacements.set(id, profile)
        }

        return next
      }
    }

    return createRankingWindow(range)
  }

  /**
   * @param job - Subscribers present when the prefix has been selected.
   * @param peers - Ranked candidates before per-page filtering.
   * @returns IDs absent from every visible selection, if any.
   */
  function findSkippedProfiles(
    job: QueryJob,
    peers: readonly { peerId: string }[],
  ) {
    for (const reader of job.readers.values()) {
      if (!reader.excluded && reader.limit >= peers.length) {
        return
      }
    }

    const visible = new Uint8Array(peers.length)

    for (const { excluded, limit } of job.readers.values()) {
      let remaining = limit

      for (let i = 0; i < peers.length && remaining; i++) {
        if (!excluded?.has(peers[i]!.peerId)) {
          visible[i] = 1
          remaining--
        }
      }
    }

    let skipped: Set<string> | undefined

    for (const [i, element] of visible.entries()) {
      if (!element) {
        skipped ??= new Set()
        skipped.add(peers[i]!.peerId)
      }
    }

    return skipped
  }

  /**
   * @param reader - Possibly late subscriber.
   * @param result - Shared prefix with zero or more unread profiles.
   * @param skipped - Peers omitted by every subscriber at selection time.
   * @returns Whether the prefix covers the entire visible selection.
   */
  function covers(
    reader: QueryReader,
    result: Snapshot,
    skipped?: Set<string>,
  ) {
    const required = requiredPrefix(reader, result.ranking)

    if (
      result.ranking.length < result.participants
      && required > result.ranking.length
    ) {
      return false
    }

    if (skipped) {
      for (let i = 0; i < Math.min(required, result.ranking.length); i++) {
        const id = result.ranking[i]!.peerId

        if (skipped.has(id) && !reader.excluded?.has(id)) {
          return false
        }
      }
    }

    return true
  }

  /**
   * Resolve covered subscribers and leave larger late requests queued.
   * @param job - Subscription group.
   * @param result - Shared ranking prefix.
   * @param skipped - Profiles omitted from the result.
   */
  function deliver(job: QueryJob, result: Snapshot, skipped?: Set<string>) {
    for (const [page, reader] of job.readers) {
      // A larger request can arrive after selection, during profile hydration.
      if (!covers(reader, result, skipped)) {
        continue
      }

      const { excluded, limit } = reader
      let ranking = result.ranking

      if (excluded) {
        ranking = []

        for (const peer of result.ranking) {
          if (!excluded.has(peer.peerId)) {
            ranking.push(peer)

            if (ranking.length === limit) {
              break
            }
          }
        }
      } else if (ranking.length > limit) {
        ranking = ranking.slice(0, limit)
      }

      reader.resolve(
        ranking === result.ranking ? result : { ...result, ranking },
      )
      job.readers.delete(page)
      subscriptions.delete(page)
    }
  }

  /**
   * @param metadata - Select the independent checkpoint lane.
   * @param projection - Only admit jobs covered by an idle event window.
   * @returns The oldest eligible job, allowing at most two consecutive priority jumps.
   */
  function selectJob(metadata: boolean, projection: boolean) {
    let next: [string, QueryJob] | undefined
    let oldest: QueryJob | undefined
    let best = 0
    const cached = recent
    const bounds = cached?.window?.range
    const now = Date.now()

    for (const entry of jobs) {
      const [key, job] = entry

      if (job === active || job.metadata !== metadata || job.cached) {
        continue
      }

      if (metadata) {
        return entry
      }

      oldest ??= job

      if (!projection && overtakes >= 2) {
        overtakes = 0

        return entry
      }

      let priority = 0

      if (
        bounds
        && cached?.window?.table
        && cached.filters === job.filters
        && cached.expires > now
        && job.generation === getGeneration?.()
      ) {
        const { range } = job.readers.values().next().value!.query

        if (range.startMs + RETENTION_MS > now) {
          if (bounds.startMs <= range.startMs && bounds.endMs >= range.endMs) {
            priority = key === cached.key ? 3 : 2
          } else if (
            bounds.startMs < range.endMs
            && bounds.endMs > range.startMs
          ) {
            priority = 1
          }
        }
      }

      if (projection && priority < 2) {
        continue
      }

      if (!next || priority > best) {
        next = entry
        best = priority
      }

      if (best === 3) {
        break
      }
    }

    if (!projection && next) {
      overtakes = oldest === next[1] ? 0 : overtakes + 1
    }

    return next
  }

  /**
   * A contained replay may run alongside a cold scan with its own window. The
   * regular lane waits before starting another job so each window has one writer.
   * @param metadata - Process requests with an explicitly empty kind selection.
   * @param projection - Drain contained replays while an unrelated scan owns the regular lane.
   */
  async function drain(metadata: boolean, projection = false) {
    if (!metadata && projecting) {
      return
    }

    if (!projection && running.has(metadata)) {
      if (
        !metadata
        && active
        && recent?.window
        && activeWindow !== recent.window
      ) {
        drain(false, true)
      }

      return
    }

    if (projection) {
      projecting = true
    } else {
      running.add(metadata)
    }

    try {
      while (jobs.size) {
        if (!metadata && !projection && projecting) {
          break
        }

        const next = selectJob(metadata, projection)

        if (!next) {
          break
        }

        const [key, job] = next

        if (!metadata && !projection) {
          active = job
        }

        try {
          const first = job.readers.values().next().value!
          const getCapacity = (candidates?: readonly { peerId: string }[]) => {
            let capacity = 0

            // Even if all excluded peers rank first, this prefix covers every active request.
            for (const reader of job.readers.values()) {
              capacity = Math.max(capacity, requiredPrefix(reader, candidates))
            }

            return capacity
          }
          const cached = recent
          const window = getRankingWindow(cached, job, first.query)

          if (!metadata && !projection) {
            activeWindow = window
          }

          let result: Snapshot
          let skipped: Set<string> | undefined

          if (
            cached
            && cached.filters === job.filters
            && Date.now() < cached.expires
            && job.generation === getGeneration?.()
            && cached.result
            && Array.from(job.readers.values()).every(reader =>
              covers(reader, cached.result!, cached.skipped),
            )
            && (cached.key === key
              || (!projection
                && (await canReuseRange(cached, job, first.query))))
          ) {
            // Preserve the same cancellation window as an asynchronous database read.
            skipped = cached.skipped
            result = await Promise.resolve(cached.result)
          } else {
            const replay = window && window === cached?.window
            const inherited = !!window?.profiles.size

            result = read
              ? await read(first.query, job.controller.signal, getCapacity)
              : await readCircle(
                  first.query,
                  job.controller.signal,
                  getCapacity,
                  {
                    window,
                    selectSkipped(peers) {
                      return (skipped = findSkippedProfiles(job, peers))
                    },
                    getPendingEdges() {
                      // Only queued readers of the same version and stream set
                      // can benefit from prefetching during an expensive scan.
                      const { range } = first.query
                      let edges: CircleQuery['range'] | undefined

                      for (const other of jobs.values()) {
                        if (
                          other === job
                          || other.cached
                          || other.filters !== job.filters
                          || other.generation !== job.generation
                        ) {
                          continue
                        }

                        const next = other.readers.values().next().value
                          ?.query.range

                        if (
                          next
                          && next.startMs < range.endMs
                          && range.startMs < next.endMs
                        ) {
                          edges ??= { ...next }
                          edges.startMs = Math.min(edges.startMs, next.startMs)
                          edges.endMs = Math.min(edges.endMs, next.endMs)
                        }
                      }

                      return edges
                    },
                  },
                )

            // The retention cutoff can move through a long interval even without a write.
            if (
              getGeneration
              && job.generation >= 0
              && job.generation === getGeneration()
              && !job.controller.signal.aborted
              && !metadata
              && !projection
              && (!read || result.ranking.length <= MAX_REUSED_PEERS)
            ) {
              const now = Date.now()
              let expires = Math.min(
                (replay
                  || inherited
                  || (!window
                    && cached?.overflow
                    && cached.filters === job.filters))
                  && cached
                  ? cached.expires
                  : now + REUSE_MS,
                first.query.range.startMs + RETENTION_MS,
              )

              // An exact prefix can bypass hydration. Expire it when its oldest
              // checkpoint crosses the inclusive retention boundary.
              if (result.ranking.length <= MAX_REUSED_PEERS) {
                for (const run of result.runs) {
                  expires = Math.min(
                    expires,
                    run.updatedAtMs + RETENTION_MS + 1,
                  )
                }
              }

              if (expires > now) {
                clearSnapshot()
                recent = {
                  key,
                  filters: job.filters,
                  overflow:
                    window?.remaining === -1
                      ? { ...first.query.range }
                      : !window && cached?.filters === job.filters
                        ? cached.overflow
                        : undefined,
                  window:
                    window?.pages.size
                    && (replay || result.totals.total >= MIN_WINDOW_EVENTS)
                      ? window
                      : undefined,
                  range: { ...first.query.range },
                  result:
                    result.ranking.length <= MAX_REUSED_PEERS
                      ? result
                      : undefined,
                  skipped:
                    result.ranking.length <= MAX_REUSED_PEERS
                      ? skipped
                      : undefined,
                  expires,
                }
                expiry = setTimeout(clearSnapshot, expires - now)
              }
            }
          }

          deliver(job, result, skipped)
        } catch (error) {
          for (const reader of job.readers.values()) {
            reader.reject(error)
          }

          for (const page of job.readers.keys()) {
            subscriptions.delete(page)
          }

          job.readers.clear()
        } finally {
          if (!metadata && !projection) {
            active = undefined
            activeWindow = undefined
          }

          // A cancelled key can have a new job before its previous transaction has drained.
          if (jobs.get(key) === job && !job.readers.size) {
            jobs.delete(key)
          }
        }

        // Drain the next covered request even if it arrived during the last
        // replay. Yield immediately when the cold lane finishes or changes owner.
        if (
          projection
          && (!active || !recent?.window || activeWindow === recent.window)
        ) {
          break
        }
      }
    } finally {
      if (projection) {
        projecting = false

        if (!running.has(false)) {
          drain(false)
        }
      } else {
        running.delete(metadata)
      }
    }
  }

  /**
   * @param query - Validated ranking filters.
   * @param page - Stable caller identity across filter changes.
   * @param generation - Isolate snapshots across a scan or clear.
   * @param requestId - Unique ID for late cancellation checks.
   * @returns Current result, or undefined for a superseded reader.
   */
  function request(
    query: CircleQuery,
    page: string,
    generation = 0,
    requestId?: string,
  ) {
    const filters = JSON.stringify([
      generation,
      query.ownerId,
      query.direction,
      [...new Set(query.kinds ?? CIRCLE_INTERACTION_KINDS)].sort(),
    ])
    const key = JSON.stringify([
      filters,
      query.range.startMs,
      query.range.endMs,
    ])
    const existing = jobs.get(key)
    const reader = existing?.readers.get(page)

    if (reader) {
      if (
        reader.requestId === requestId
        && reader.query.limit === query.limit
        && JSON.stringify(reader.query.excludedIds)
          === JSON.stringify(query.excludedIds)
      ) {
        return reader.promise
      }

      const replacement = createReader(query, requestId)

      existing!.readers.set(page, replacement)
      reader.resolve(undefined)

      return replacement.promise
    }

    cancel(page)
    const job: QueryJob = existing ?? {
      metadata: query.kinds?.length === 0,
      filters,
      generation,
      controller: new AbortController(),
      readers: new Map<string, QueryReader>(),
    }
    const subscription = createReader(query, requestId)

    job.readers.set(page, subscription)
    jobs.set(key, job)
    subscriptions.set(page, key)

    if (
      !existing
      && recent?.key === key
      && recent.result
      && Date.now() < recent.expires
      && generation === getGeneration?.()
      && covers(subscription, recent.result, recent.skipped)
    ) {
      const cached = recent

      job.cached = true
      queueMicrotask(() => {
        if (jobs.get(key) !== job) {
          return
        }

        job.cached = false

        if (
          recent === cached
          && Date.now() < cached.expires
          && generation === getGeneration?.()
        ) {
          deliver(job, cached.result!, cached.skipped)

          if (!job.readers.size) {
            jobs.delete(key)
          }
        }

        drain(job.metadata)
      })
    } else {
      drain(job.metadata)
    }

    return subscription.promise
  }

  return {
    request,
    cancel,
    clearSnapshot,
  }
}
