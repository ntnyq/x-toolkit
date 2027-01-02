import { wrap } from 'idb'
import { CIRCLE_PARTICIPANT_LIMITS } from '~/schemas/interaction-circle/model'
import type { CircleDatabaseSchema } from './database'
import type { InteractionPeer } from './ranking'

/**
 * Allow two 37-event shifts and a few extra replacements for timestamp ties.
 */
export const PROFILE_RESERVE = 80
/**
 * The visible picture and replacements share the same avatar character budget.
 */
const MAX_WINDOW_PROFILES = Math.max(...CIRCLE_PARTICIPANT_LIMITS)
/**
 * Bound retained avatar URLs independently of the number of visible peers.
 */
const MAX_PROFILE_CHARACTERS = 131072
/**
 * Minimum group length before a bounded range request replaces point reads.
 */
const MIN_CLUSTER = 16

/**
 * Profile data is detached from the reusable counters in the ranking table.
 */
type Profile = CircleDatabaseSchema['profiles']['value'] | undefined
/**
 * Ranking row whose directory entry may be absent or deliberately skipped.
 */
type Row = InteractionPeer & {
  /**
   * Profile visible to this set of subscribers, if available.
   */
  profile: Profile
}

/**
 * @param id - Decimal identifier kept as text outside this bounded suffix.
 * @param start - Offset of the last six digits or the beginning of a short ID.
 * @returns Exact numeric suffix without allocating a substring for each sparse key.
 */
function readSuffix(id: string, start: number) {
  let value = 0

  for (let i = start; i < id.length; i++) {
    value = value * 10 + id.codePointAt(i)! - 48
  }

  return value
}

/**
 * Find dense clusters using the last six digits only, with exact leading digits.
 * @param rows - Missing profiles in lexical order.
 * @param start - First unprocessed row.
 * @param limit - Maximum rows to combine.
 * @returns Exclusive end of a cluster with at most one intervening ID per row.
 */
function findClusterEnd(rows: Row[], start: number, limit: number) {
  const first = rows[start]!.peerId
  const split = Math.max(0, first.length - 6)
  const value = readSuffix(first, split)
  const stop = Math.min(rows.length, start + limit)
  let end = start + 1

  while (end < stop) {
    const id = rows[end]!.peerId

    if (
      id.length !== first.length
      || readSuffix(id, split) - value > (end - start) * 2
      || !id.startsWith(first.slice(0, split))
    ) {
      break
    }

    end++
  }

  return end
}

/**
 * Attach hits and negative results once before opening a snapshot transaction.
 * @param peers - Detached winners and bounded replacements.
 * @param skipped - Peers hidden from every subscriber.
 * @param cache - Visible directory for the current generation.
 * @param replacements - Directory beyond the visible picture.
 * @returns Display order and unresolved rows sharing the same objects.
 */
export function prepareRankingProfiles(
  peers: InteractionPeer[],
  skipped?: Set<string>,
  cache?: Map<string, Profile>,
  replacements?: Map<string, Profile>,
) {
  const ranking = peers as Row[]
  const missing: Row[] = []

  for (const peer of ranking) {
    if (skipped?.has(peer.peerId)) {
      continue
    }

    if (cache?.has(peer.peerId)) {
      peer.profile = cache.get(peer.peerId)
    } else if (replacements?.has(peer.peerId)) {
      peer.profile = replacements.get(peer.peerId)
    } else {
      missing.push(peer)
    }
  }

  return {
    ranking,
    missing,
    directoryBytes: 0,
  }
}

/**
 * Read visible profiles without changing ranking order. Reuse completed request slots in
 * groups so profile decoding can overlap IndexedDB work within a fixed budget.
 * @param store - Native store, omitted when the versioned directory covers all rows.
 * @param ownerId - Account prefix of every requested key.
 * @param prepared - Detached rows with versioned hits already attached.
 * @param batchSize - Maximum independent requests per batch.
 * @param signal - Abort on cancellation between batches.
 * @param skipped - Peers hidden from all subscribers.
 * @param cache - Optional versioned directory scoped to a single owner.
 * @param replacements - Separate directory for the bounded reserve beyond a full picture.
 * @returns The original row order with available profiles attached.
 */
export async function readRankingProfiles(
  store: IDBObjectStore | undefined,
  ownerId: string,
  prepared: ReturnType<typeof prepareRankingProfiles>,
  batchSize: number,
  signal?: AbortSignal,
  skipped?: Set<string>,
  cache?: Map<string, Profile>,
  replacements?: Map<string, Profile>,
) {
  const { ranking, missing } = prepared

  if (!missing.length) {
    return ranking
  }

  if (!store) {
    throw new Error('Missing profile snapshot')
  }

  // Only the largest two picture sizes amortize sorting and range detection.
  const large = missing.length >= 500

  if (large) {
    missing.sort((a, b) =>
      a.peerId < b.peerId ? -1 : Number(a.peerId > b.peerId),
    )
  }

  // Compact sparse misses in place. The write cursor never overtakes unread rows.
  const points = missing
  let pointCount = 0
  let requestLimit = batchSize

  // Use the directory character budget for the next pair of range requests.
  // The current reads keep their original bounds even when decoding large URLs.
  function adjustLimit(characters: number, count: number) {
    if (characters > MAX_PROFILE_CHARACTERS / 2) {
      requestLimit = Math.min(
        requestLimit,
        Math.max(
          MIN_CLUSTER,
          Math.floor((MAX_PROFILE_CHARACTERS * count) / (2 * characters)),
        ),
      )
    }
  }

  // Sort only the missing rows. A range is capped even when unrelated keys
  // of another length interleave with the requested numeric suffixes.
  for (let start = 0; start < missing.length;) {
    const end = large ? findClusterEnd(missing, start, requestLimit) : start + 1
    const length = end - start

    if (length < MIN_CLUSTER) {
      while (start < end) {
        points[pointCount++] = missing[start++]!
      }

      continue
    }

    // Queue at most two neighboring clusters before awaiting either read.
    // Resolve both together so cancellation cannot strand a rejected request.
    const cursor = start
    const second =
      end < missing.length ? findClusterEnd(missing, end, requestLimit) : end
    const bounds = second - end >= MIN_CLUSTER ? [end, second] : [end]
    const ranges = await Promise.all(
      bounds.map(async (stop, index) => {
        const start = index ? end : cursor
        const length = stop - start

        signal?.throwIfAborted()
        const from = missing[start]!.peerId
        const to = missing[stop - 1]!.peerId
        const split = Math.max(0, from.length - 6)
        const span = readSuffix(to, split) - readSuffix(from, split) + 1
        const cap = Math.min(
          length * 2,
          Math.max(span, length + Math.ceil(length / 4) + 1),
        )
        const values: NonNullable<Profile>[] = await wrap(
          store.getAll(IDBKeyRange.bound([ownerId, from], [ownerId, to]), cap),
        )

        return {
          values,
          cap,
          stop,
        }
      }),
    )

    for (const { values, cap, stop } of ranges) {
      let characters = 0

      for (const value of values) {
        characters += value.avatarUrl?.length ?? 0
      }

      adjustLimit(characters, values.length)
      const last = values.at(-1)?.userId
      let i = 0

      while (start < stop) {
        const peer = missing[start++]!

        while (i < values.length && values[i]!.userId < peer.peerId) {
          i++
        }

        if (values[i]?.userId === peer.peerId) {
          peer.profile = values[i]
        } else if (values.length === cap && last && peer.peerId > last) {
          points[pointCount++] = peer
        }
      }
    }
  }

  points.length = pointCount
  const requests: (IDBRequest<Profile> | undefined)[] = []
  // IndexedDB copies the compound key synchronously before returning a request.
  const key = [ownerId, '']

  // Keep one bounded queue, replenishing completed slots only after decoding.
  // Small pictures wait for the full batch to preserve cancellation boundaries.
  // Drain half the queue before replenishing so decode work overlaps
  // the remaining reads even when the directory has few consecutive keys.
  let issued = 0

  for (let start = 0; start < points.length;) {
    const step = large ? Math.ceil(requestLimit / 2) : requestLimit

    signal?.throwIfAborted()
    const end = Math.min(start + requestLimit, points.length)

    while (issued < end) {
      key[1] = points[issued]!.peerId
      requests[issued % batchSize] = store.get(key)
      issued++
    }

    // IndexedDB delivers request events in order, including on transaction abort.
    const ready = Math.min(start + step, end)

    await wrap(requests[(ready - 1) % batchSize]!)
    signal?.throwIfAborted()

    let characters = 0

    for (let i = start; i < ready; i++) {
      const profile = requests[i % batchSize]!.result

      points[i]!.profile = profile
      characters += profile?.avatarUrl?.length ?? 0
      // Drop native wrappers as soon as their detached values are available.
      requests[i % batchSize] = undefined
    }

    adjustLimit(characters, ready - start)
    start = ready
  }

  if (cache) {
    // Prune before inserting so minor shifts do not double the backing map.
    const keep = cache.size ? new Set<string>() : undefined

    // Reuse the exhausted request plan while rotating the directory.
    const additions = missing

    additions.length = 0

    replacements?.clear()
    let retained = 0
    let characters = 0
    let directoryBytes = 0

    for (const peer of ranking) {
      if (skipped?.has(peer.peerId)) {
        continue
      }

      characters += peer.profile?.avatarUrl?.length ?? 0

      if (characters > MAX_PROFILE_CHARACTERS) {
        break
      }

      // Estimate map entries, row headers and two bytes per retained character.
      directoryBytes +=
        64
        + peer.peerId.length * 2
        + (peer.profile
          ? 80
            + 2
              * ((peer.profile.avatarUrl?.length ?? 0)
                + (peer.profile.handle?.length ?? 0))
          : 0)

      if (retained >= MAX_WINDOW_PROFILES) {
        if (!replacements || replacements.size >= PROFILE_RESERVE) {
          break
        }

        replacements.set(peer.peerId, peer.profile)
        continue
      }

      keep?.add(peer.peerId)

      if (!cache.has(peer.peerId)) {
        if (keep) {
          additions.push(peer)
        } else {
          cache.set(peer.peerId, peer.profile)
        }
      }

      retained++
    }

    // Retain a conservative allowance for buckets left after Map deletions.
    prepared.directoryBytes =
      directoryBytes + Math.max(0, cache.size - retained) * 32

    if (keep) {
      for (const id of cache.keys()) {
        if (!keep.has(id)) {
          cache.delete(id)
        }
      }
    }

    for (const row of additions) {
      cache.set(row.peerId, row.profile)
    }

    additions.length = 0
  }

  return ranking
}
