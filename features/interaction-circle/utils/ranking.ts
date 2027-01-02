import { CIRCLE_INTERACTION_KINDS } from '~/schemas/interaction-circle/model'

/**
 * @returns Empty direction, interaction and total counters.
 */
export function createInteractionCounts() {
  return {
    incoming: 0,
    outgoing: 0,
    reply: 0,
    quote: 0,
    mention: 0,
    repost: 0,
    total: 0,
  }
}

/**
 * Per-participant totals retained until final selection.
 */
export type InteractionPeer = ReturnType<typeof createInteractionCounts> & {
  /**
   * Numeric account identifier.
   */
  peerId: string
  /**
   * Latest matching event time in milliseconds.
   */
  lastMs: number
}

/**
 * Allocate counters when a participant repeats or qualifies for the ranking.
 * @param peerId - Account being counted.
 * @param lastMs - Timestamp of the first event encountered for this peer.
 * @returns Mutable counters owned by the current query only.
 */
export function createInteractionPeer(
  peerId: string,
  lastMs: number,
): InteractionPeer {
  return {
    peerId,
    lastMs,
    incoming: 0,
    outgoing: 0,
    reply: 0,
    quote: 0,
    mention: 0,
    repost: 0,
    total: 0,
  }
}

/**
 * One time slot for each direction and kind combination.
 */
export const SLOT_COUNT = CIRCLE_INTERACTION_KINDS.length * 2

/**
 * @param time - First event time in milliseconds.
 * @param direction - First event direction.
 * @param kind - First event kind.
 * @returns A compact singleton, or undefined outside exact integer arithmetic.
 */
export function encodeSingleInteraction(
  time: number,
  direction: 'incoming' | 'outgoing',
  kind: (typeof CIRCLE_INTERACTION_KINDS)[number],
) {
  const code =
    time * SLOT_COUNT
    + CIRCLE_INTERACTION_KINDS.indexOf(kind) * 2
    + (direction === 'incoming' ? 1 : 0)

  return Number.isSafeInteger(code) ? code : undefined
}

/**
 * @param peerId - Participant to expand on a second interaction or heap admission.
 * @param code - Encoded singleton time, kind and direction.
 * @returns Full counters for this participant.
 */
export function expandInteraction(peerId: string, code: number) {
  const peer = createInteractionPeer(peerId, Math.floor(code / SLOT_COUNT))

  peer.total = 1
  peer[code % 2 ? 'incoming' : 'outgoing'] = 1
  peer[CIRCLE_INTERACTION_KINDS[Math.floor((code % SLOT_COUNT) / 2)]!] = 1

  return peer
}

/**
 * @param a - First peer.
 * @param b - Second peer.
 * @returns Descending frequency and recency, then ascending identifier.
 */
function compareInteractionRank(a: InteractionPeer, b: InteractionPeer) {
  return (
    b.total - a.total
    || b.lastMs - a.lastMs
    || (a.peerId < b.peerId ? -1 : a.peerId === b.peerId ? 0 : 1)
  )
}

/**
 * Select at most the requested number of peers while counting all mutual interactions.
 * @param peers - Aggregate counts including excluded users.
 * @param peers.forEach - Visit every active slot exactly once.
 * @param limit - Positive picture capacity from the query schema.
 * @param excluded - IDs omitted only from the picture.
 * @param getId - Restore the decimal ID only for exclusions, ties and winners.
 * @returns Ordered peers and the unfiltered mutual count.
 */
export function selectInteractionRanking(
  peers: {
    forEach: (
      visit: (value: InteractionPeer | number, id: string | number) => void,
    ) => void
  },
  limit: number,
  excluded: Set<string>,
  getId: (id: string | number) => string = String,
) {
  const ranking: InteractionPeer[] = []
  let mutual = 0

  // Keep the lowest ranked candidate at the root. Only better peers displace it.
  function siftDown(index: number) {
    const candidate = ranking[index]!

    while (index * 2 + 1 < ranking.length) {
      let child = index * 2 + 1

      if (
        child + 1 < ranking.length
        && compareInteractionRank(ranking[child + 1]!, ranking[child]!) > 0
      ) {
        child++
      }

      if (compareInteractionRank(candidate, ranking[child]!) >= 0) {
        break
      }

      ranking[index] = ranking[child]!
      index = child
    }

    ranking[index] = candidate
  }

  peers.forEach((value, id) => {
    if (typeof value !== 'number' && value.incoming && value.outgoing) {
      mutual++
    }

    if (excluded.size && excluded.has(getId(id))) {
      return
    }

    // Column scans reuse one counter object. Materialize only admitted rows.
    if (ranking.length === limit) {
      const worst = ranking[0]!
      const time =
        typeof value === 'number'
          ? Math.floor(value / SLOT_COUNT)
          : value.lastMs
      const total = typeof value === 'number' ? 1 : value.total

      if (
        worst.total > total
        || (worst.total === total
          && (time < worst.lastMs
            || (time === worst.lastMs && getId(id) >= worst.peerId)))
      ) {
        return
      }
    }

    const peer =
      typeof value === 'number'
        ? expandInteraction(getId(id), value)
        : value.peerId
          ? value
          : { ...value, peerId: getId(id) }

    if (ranking.length < limit) {
      ranking.push(peer)

      if (ranking.length === limit) {
        for (let i = Math.floor(limit / 2) - 1; i >= 0; i--) {
          siftDown(i)
        }
      }
    } else if (compareInteractionRank(peer, ranking[0]!) < 0) {
      ranking[0] = peer
      siftDown(0)
    }
  })

  return {
    mutual,
    ranking: ranking.sort(compareInteractionRank),
  }
}
