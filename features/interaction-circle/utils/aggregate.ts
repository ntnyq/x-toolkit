import { DEFAULT_CIRCLE_PARTICIPANT_LIMIT } from '~/schemas/interaction-circle/model'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type {
  CircleCapturePage,
  CircleSource,
} from '~/schemas/interaction-circle/model'

/**
 * Unique owner/action/peer record with all observed sources.
 */
export type CircleInteraction = CircleCapturePage['events'][number] & {
  ownerId: string
  sources: CircleSource[]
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
  const counts = () => ({
    incoming: 0,
    outgoing: 0,
    reply: 0,
    quote: 0,
    mention: 0,
    repost: 0,
    total: 0,
  })
  const totals = counts()
  const peers = new Map<
    string,
    ReturnType<typeof counts> & { peerId: string; lastMs: number }
  >()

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

    const peer = peers.get(peerId) ?? { peerId, lastMs: 0, ...counts() }

    peer.lastMs = Math.max(peer.lastMs, occurredAtMs)

    for (const group of [peer, totals]) {
      group.total++
      group[direction]++
      group[kind]++
    }

    peers.set(peerId, peer)
  }

  const ranking = [...peers.values()].sort(
    (a, b) =>
      b.total - a.total
      || b.lastMs - a.lastMs
      || (a.peerId < b.peerId ? -1 : 1),
  )

  // Exclusions change only the picture, never aggregate counts or mutual totals.
  const excluded = new Set(query.excludedIds)

  return {
    totals,
    participants: peers.size,
    mutual: ranking.filter(peer => peer.incoming && peer.outgoing).length,
    ranking: ranking
      .filter(peer => !excluded.has(peer.peerId))
      .slice(0, query.limit ?? DEFAULT_CIRCLE_PARTICIPANT_LIMIT),
  }
}
