import {
  CIRCLE_INTERACTION_KINDS,
  DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
} from '~/schemas/interaction-circle/model'
import {
  createInteractionCounts,
  createInteractionPeer,
  encodeSingleInteraction,
  expandInteraction,
  selectInteractionRanking,
} from './ranking'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type {
  CircleCapturePage,
  CircleSource,
} from '~/schemas/interaction-circle/model'
import type { InteractionPeer } from './ranking'

/**
 * Unique owner/action/peer record with all observed sources.
 */
export type CircleInteraction = CircleCapturePage['events'][number] & {
  ownerId: string
  sources: CircleSource[]
}

/**
 * Preserve the first observation at equal priority and union its provenance.
 * @param old - Previously committed action for the same account and peer.
 * @param incoming - Newly observed or migrated action.
 * @returns The original reference when no write is necessary.
 */
export function mergeInteraction(
  old: CircleInteraction | undefined,
  incoming: CircleInteraction,
) {
  if (!old) {
    return incoming
  }

  const preferred =
    CIRCLE_INTERACTION_KINDS.indexOf(incoming.kind)
    < CIRCLE_INTERACTION_KINDS.indexOf(old.kind)
      ? incoming
      : old
  const extra = incoming.sources.filter(source => !old.sources.includes(source))

  if (preferred === old && !extra.length) {
    return old
  }

  return {
    ...preferred,
    sources: [...old.sources, ...new Set(extra)],
  }
}

/**
 * Use local calendar boundaries so a DST transition need not span 24 hours.
 * @param period - Inclusive local dates or number of days ending today.
 * @param today - Reference date for presets.
 * @returns Half-open UTC millisecond interval.
 */
export function getCircleRange(
  period: 1 | 7 | 30 | { start: string; end: string } = 7,
  today = new Date(),
) {
  function midnight(day: string) {
    const date = new Date(`${day}T00:00:00`)

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || date.getDate() !== Number(day.slice(-2))
    ) {
      throw new RangeError('Invalid date')
    }

    return date
  }

  const start =
    typeof period === 'number' ? new Date(today) : midnight(period.start)
  const end =
    typeof period === 'number' ? new Date(today) : midnight(period.end)

  start.setHours(0, 0, 0, 0)
  end.setHours(0, 0, 0, 0)

  if (typeof period === 'number') {
    start.setDate(start.getDate() - period + 1)
  }

  end.setDate(end.getDate() + 1)

  if (!(start < end)) {
    throw new RangeError('Invalid period')
  }

  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
  }
}

/**
 * Rank peers after filtering, retaining totals before truncation.
 * @param events - Deduplicated local actions.
 * @param query - Owner, interval and optional filters.
 * @returns Direction and kind counts with deterministic ties.
 */
export function aggregateInteractions(
  events: CircleInteraction[],
  query: CircleQuery,
) {
  const aggregation = createInteractionAggregation(query)

  aggregation.add(events)

  return aggregation.finish()
}

/**
 * Accumulate bounded database pages without retaining their event objects.
 * @param query - Immutable owner, calendar window and participant filters.
 * @returns Page consumer and a single-use finalizer that releases the participant map.
 */
export function createInteractionAggregation(query: CircleQuery) {
  const totals = createInteractionCounts()
  const peers = new Map<string | number, InteractionPeer | number>()

  function increment(
    counts: ReturnType<typeof createInteractionCounts>,
    direction: CircleInteraction['direction'],
    kind: CircleInteraction['kind'],
  ) {
    counts.total++
    counts[direction]++
    counts[kind]++
  }

  /**
   * @param events - Next page from the same transaction.
   */
  function add(events: CircleInteraction[]) {
    for (const event of events) {
      const { peerId, occurredAtMs, kind, direction } = event

      if (
        event.ownerId !== query.ownerId
        || peerId === query.ownerId
        || occurredAtMs < query.range.startMs
        || occurredAtMs >= query.range.endMs
        || (query.direction && direction !== query.direction)
        || (query.kinds && !query.kinds.includes(kind))
      ) {
        continue
      }

      addInteraction(peerId, occurredAtMs, direction, kind)
    }
  }

  /**
   * Add one already filtered event without materializing its source record.
   * @param peerId - Participant identifier.
   * @param occurredAtMs - Interaction time.
   * @param direction - Selected direction.
   * @param kind - Selected interaction kind.
   */
  function addInteraction(
    peerId: string | number,
    occurredAtMs: number,
    direction: CircleInteraction['direction'],
    kind: CircleInteraction['kind'],
  ) {
    let peer = peers.get(peerId)

    increment(totals, direction, kind)

    if (peer === undefined) {
      const code = encodeSingleInteraction(occurredAtMs, direction, kind)

      if (code !== undefined) {
        peers.set(peerId, code)

        return
      }

      peer = createInteractionPeer(String(peerId), occurredAtMs)
      peers.set(peerId, peer)
    } else if (typeof peer === 'number') {
      peer = expandInteraction(String(peerId), peer)
      peers.set(peerId, peer)
    }

    if (occurredAtMs > peer.lastMs) {
      peer.lastMs = occurredAtMs
    }

    increment(peer, direction, kind)
  }

  /**
   * @param capacity - Unfiltered candidate count for a shared ranking.
   * @returns Final ranking and untruncated counts after all pages have been read.
   */
  function finish(capacity?: number) {
    const limit = capacity ?? query.limit ?? DEFAULT_CIRCLE_PARTICIPANT_LIMIT
    const excluded = new Set<string>(capacity ? undefined : query.excludedIds)

    const participants = peers.size
    const result = selectInteractionRanking(peers, limit, excluded)

    // Discard non-ranked peers before the asynchronous profile reads.
    peers.clear()

    return {
      totals,
      participants,
      ...result,
    }
  }

  return {
    add,
    addInteraction,
    finish,
  }
}
