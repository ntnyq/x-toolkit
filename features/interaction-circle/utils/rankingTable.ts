import {
  CIRCLE_INTERACTION_KINDS,
  DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
} from '~/schemas/interaction-circle/model'
import { decodeRankingTime, RANKING_TIME_WIDTH } from './database'
import {
  createInteractionCounts,
  createInteractionPeer,
  encodeSingleInteraction,
  expandInteraction,
  selectInteractionRanking,
  SLOT_COUNT,
} from './ranking'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { CircleInteraction } from './aggregate'
import type { InteractionPeer } from './ranking'

/**
 * Ten low slot bits select the row in a 1024-entry column block.
 */
const BLOCK_SHIFT = 10
/**
 * A power of two keeps slot offsets independent of table growth.
 */
const BLOCK_SIZE = 1 << BLOCK_SHIFT

/**
 * Decimal sentinel for each leading-zero count in a nonzero 32-bit head.
 * A head is in [10^n, 2*10^n), so its largest power of two is always within
 * a factor of two of 10^n. Rounding its decimal logarithm recovers n exactly.
 */
const HEAD_SCALES = Array.from(
  { length: 32 },
  (_, zeros) => 10 ** Math.round(Math.log10(2 ** (31 - zeros))),
)

/**
 * Mix all three decimal limbs before linear probing. Equality always checks all limbs.
 * @param high - Leading digits with a sentinel.
 * @param middle - Middle nine digits.
 * @param low - Final nine digits.
 * @returns A mixed 32-bit hash for the current bucket count.
 */
function hashPeer(high: number, middle: number, low: number) {
  const hash =
    Math.imul(high, 0x9e3779b1)
    ^ Math.imul(middle, 0x85ebca77)
    ^ Math.imul(low, 0xc2b2ae3d)

  return hash ^ (hash >>> 16)
}

/**
 * @returns One block of exact decimal identifiers and singleton interaction codes.
 */
function createBlock() {
  return {
    high: undefined as Uint8Array | Uint32Array | undefined,
    commonMiddle: 0,
    middle: undefined as Uint32Array | undefined,
    low: new Uint32Array(BLOCK_SIZE),
    codes: new Uint32Array(BLOCK_SIZE) as
      | Uint32Array
      | Float64Array
      | undefined,
    base: 0,
    hasBase: false,
    // Removals may leave an overestimate, which is safe for pruning.
    latest: 0,
    active: new Uint32Array(BLOCK_SIZE / 32),
    counts: undefined as (Uint16Array | Uint32Array | undefined)[] | undefined,
    // Each of the eight 128-slot groups tracks its own active counters.
    usage: undefined as Uint8Array | undefined,
  }
}

/**
 * Apply an event without allocating a counter closure per visited slot.
 * @param counts - Interleaved totals, incoming, replies, quotes and reposts.
 * @param offset - Start of this participant's counters.
 * @param incoming - Whether the participant initiated the interaction.
 * @param category - Interaction kind to count.
 * @param amount - Signed change when an event enters or leaves the range.
 */
function changeCounters(
  counts: Uint16Array | Uint32Array,
  offset: number,
  incoming: boolean,
  category: CircleInteraction['kind'],
  amount: number,
) {
  counts[offset] = counts[offset]! + amount

  if (incoming) {
    counts[offset + 1] = counts[offset + 1]! + amount
  }

  if (category !== 'mention') {
    const k = offset + (category === 'reply' ? 2 : category === 'quote' ? 3 : 4)

    counts[k] = counts[k]! + amount
  }
}

/**
 * Intern decimal IDs once across all date windows. Slot zero represents the owner.
 * @param ownerId - Verified account omitted from totals.
 * @returns A reusable aggregate with independent immutable ranking snapshots.
 */
export function createRankingTable(ownerId: string) {
  const blocks: ReturnType<typeof createBlock>[] = []
  const dirty = new Set<number>()
  const totals = createInteractionCounts()
  let slots: Uint16Array | Uint32Array = new Uint16Array(BLOCK_SIZE * 2)
  let size = 0
  let participants = 0
  let capacity = slots.length
  // A short reversal can reuse the buckets until the browser needs the memory.
  let released: WeakRef<Uint16Array | Uint32Array> | undefined
  let spare: Uint16Array | undefined
  // Slots [0, unindexed) still belong to the dictionary after bucket eviction.
  let unindexed = 0
  // The final 16-bit table needs only 81920 buckets at 80% occupancy.
  // Reserving the full next power of two would repeatedly evict the index.
  const compactCapacity = 81920

  /**
   * @param hash - Mixed decimal limbs of a peer ID.
   * @param length - Current bucket count, usually a power of two.
   * @returns Initial bucket in the linear probe sequence.
   */
  function position(hash: number, length: number) {
    return length === compactCapacity
      ? (hash >>> 0) % length
      : hash & (length - 1)
  }

  let compacted = false
  // Count active peers requiring full counters, including pending latest-time repairs.
  let expanded = 0
  // Zero denotes an empty dictionary and -1 denotes multiple decimal widths.
  let idWidth = 0
  let candidates: Uint16Array | Uint32Array | undefined
  let cutoff = 0
  // A descending run of previously unseen newer peers can be inserted ahead
  // of the retained candidates without reselecting the whole dictionary.
  let newest = 0
  let headTime = 0
  let lastInserted = 0
  let inserted = 0

  /**
   * Choose the slot width independently of bucket capacity.
   * @param length - Bucket count retained across index eviction.
   */
  function rehash(length: number) {
    capacity = length
    const next =
      size > 65535 || length > compactCapacity
        ? new Uint32Array(length)
        : new Uint16Array(length)

    indexSlots(next, 0, size)
    slots = next
    unindexed = 0
  }

  /**
   * @param next - Destination hash buckets.
   * @param start - First dictionary position to restore.
   * @param end - Exclusive dictionary position.
   */
  function indexSlots(next: typeof slots, start: number, end: number) {
    for (let i = start; i < end; i++) {
      const block = blocks[i >>> BLOCK_SHIFT]!
      const j = i & (BLOCK_SIZE - 1)
      let pos = position(
        hashPeer(
          block.high?.[j] ?? 0,
          block.middle?.[j] ?? block.commonMiddle,
          block.low[j]!,
        ),
        next.length,
      )

      while (next[pos]) {
        pos = pos + 1 === next.length ? 0 : pos + 1
      }

      next[pos] = i + 1
    }
  }

  /**
   * @param key - Covering ranking key with a validated 1–25 digit peer field.
   * @param offset - Start of that field after the time separator.
   * @returns Stable one-based slot, or zero for self-interactions.
   */
  function intern(key: string, offset: number) {
    const end = key.indexOf(':', offset)

    if (end - offset === ownerId.length && key.startsWith(ownerId, offset)) {
      return 0
    }

    // Prefix a decimal 1 to preserve leading zeroes. Each limb fits exactly in 32 bits.
    let high = 0
    let middle = 0
    let low = 1

    // Split once per limb instead of branching on both boundaries per digit.
    let i = offset

    if (end - i >= 18) {
      high = 1

      while (i < end - 18) {
        high = high * 10 + key.codePointAt(i++)! - 48
      }

      low = 0
    }

    if (end - i >= 9) {
      middle = low

      while (i < end - 9) {
        middle = middle * 10 + key.codePointAt(i++)! - 48
      }

      low = 0
    }

    while (i < end) {
      low = low * 10 + key.codePointAt(i++)! - 48
    }

    if (!idWidth) {
      idWidth = end - offset
    } else if (idWidth !== end - offset) {
      idWidth = -1
    }

    if (!slots.length) {
      const previous = released?.deref()

      if (previous) {
        slots = previous
      } else {
        slots =
          capacity > compactCapacity
            ? new Uint32Array(capacity)
            : new Uint16Array(capacity)
        unindexed = size
      }

      released = undefined
    }

    if (unindexed) {
      // Spread recovery over subsequent accesses. Native suffix searches keep
      // unindexed rows reachable, including IDs that differ only in upper limbs.
      const start = Math.max(0, unindexed - BLOCK_SIZE)

      indexSlots(slots, start, unindexed)
      unindexed = start

      for (let b = 0; b * BLOCK_SIZE < start; b++) {
        const block = blocks[b]!

        for (
          let j = block.low.indexOf(low);
          j >= 0;
          j = block.low.indexOf(low, j + 1)
        ) {
          const index = b * BLOCK_SIZE + j

          if (
            index < start
            && (block.high?.[j] ?? 0) === high
            && (block.middle?.[j] ?? block.commonMiddle) === middle
          ) {
            return index + 1
          }
        }
      }
    }

    const hash = hashPeer(high, middle, low)
    let pos = position(hash, slots.length)

    while (slots[pos]) {
      const index = slots[pos]! - 1
      const block = blocks[index >>> BLOCK_SHIFT]!
      const j = index & (BLOCK_SIZE - 1)

      if (
        block.low[j] === low
        && (block.middle?.[j] ?? block.commonMiddle) === middle
        && (block.high?.[j] ?? 0) === high
      ) {
        return index + 1
      }

      pos = pos + 1 === slots.length ? 0 : pos + 1
    }

    // Grow at 80% occupancy. Slot zero is reserved, so slot 65536 needs 32 bits.
    if (
      size * 5 >= slots.length * 4
      || (size === 65535 && slots instanceof Uint16Array)
    ) {
      rehash(
        slots.length === 65536
          ? compactCapacity
          : slots.length === compactCapacity
            ? 131072
            : slots.length * 2,
      )
      pos = position(hash, slots.length)

      while (slots[pos]) {
        pos = pos + 1 === slots.length ? 0 : pos + 1
      }
    }

    const block = (blocks[size >>> BLOCK_SHIFT] ??= createBlock())
    const j = size & (BLOCK_SIZE - 1)

    if (high && !block.high) {
      block.high = new Uint8Array(BLOCK_SIZE)
    }

    if (high > 255 && block.high instanceof Uint8Array) {
      block.high = new Uint32Array(block.high)
    }

    if (high) {
      block.high![j] = high
    }

    // Decimal IDs in one block often share their middle limb. Materialize
    // the column only when a different prefix arrives, including a zero limb.
    if (!j) {
      block.commonMiddle = middle
    } else if (block.middle) {
      block.middle[j] = middle
    } else if (middle !== block.commonMiddle) {
      block.middle = new Uint32Array(BLOCK_SIZE)
      block.middle.fill(block.commonMiddle, 0, j)
      block.middle[j] = middle
    }

    block.low[j] = low
    slots[pos] = ++size

    return size
  }

  function getId(slot: string | number) {
    const index = Number(slot) - 1
    const block = blocks[index >>> BLOCK_SHIFT]!
    const j = index & (BLOCK_SIZE - 1)
    const high = block.high?.[j] ?? 0
    const middle = block.middle?.[j] ?? block.commonMiddle
    const low = String(block.low[j])

    if (!high && !middle) {
      return low.slice(1)
    }

    const head = high
      ? String(high) + String(middle).padStart(9, '0')
      : String(middle)

    return head.slice(1) + low.padStart(9, '0')
  }

  /**
   * Decode an entire descending stream page. Newly interned slots can be
   * counted together until a repeat, wider timestamp or cached prefix needs
   * the general update path.
   * @param keys - Covering primary keys from one bounded request.
   * @param offset - Start of the time field.
   * @param direction - Direction shared by the page.
   * @param kind - Interaction type shared by the page.
   * @param page - Optional columns for subsequent date shifts.
   * @param page.ids - One-based participant slots in event order.
   * @param page.times - Millisecond offsets from the page base.
   * @param page.base - Oldest timestamp, or zero for full-width times.
   */
  function appendPage(
    keys: string[],
    offset: number,
    direction: CircleInteraction['direction'],
    kind: CircleInteraction['kind'],
    page?: {
      ids: Uint16Array | Uint32Array
      times: Uint16Array | Uint32Array | Float64Array
      base: number
    },
  ) {
    const tag =
      CIRCLE_INTERACTION_KINDS.indexOf(kind) * 2
      + Number(direction === 'incoming')
    let added = 0
    let i = 0

    for (const key of keys) {
      const previous = size
      const slot = intern(key, offset + RANKING_TIME_WIDTH + 1)
      const time = decodeRankingTime(key, offset)

      if (page) {
        page.ids[i] = slot
        page.times[i++] = time - page.base
      }

      if (slot > previous && !candidates) {
        const block = blocks[previous >>> BLOCK_SHIFT]!
        const code = time * SLOT_COUNT + tag

        if (
          block.codes instanceof Uint32Array
          && block.hasBase
          && Number.isSafeInteger(code)
        ) {
          const relative = code - block.base

          if (relative > 0 && relative <= 0xffffffff) {
            const j = previous & (BLOCK_SIZE - 1)
            const word = j >>> 5

            block.codes[j] = relative
            block.active[word] = block.active[word]! | (1 << (j & 31))

            if (time > block.latest) {
              block.latest = time
            }

            added++
            continue
          }
        }
      }

      update(slot, time, direction, kind, 1)
    }

    participants += added
    totals.total += added
    totals[direction] += added
    totals[kind] += added
  }

  /**
   * @param slot - Interned peer or the owner sentinel.
   * @param time - Exact event timestamp in milliseconds.
   * @param direction - Stream direction.
   * @param kind - Stream category.
   * @param delta - Add entering events and subtract leaving events.
   */
  function update(
    slot: number,
    time: number,
    direction: CircleInteraction['direction'],
    kind: CircleInteraction['kind'],
    delta: 1 | -1,
  ) {
    if (!slot) {
      return
    }

    totals.total += delta
    totals[direction] += delta
    totals[kind] += delta
    const index = slot - 1
    const block = blocks[index >>> BLOCK_SHIFT]!
    const j = index & (BLOCK_SIZE - 1)

    if (time > block.latest) {
      block.latest = time
    }

    let codes = (block.codes ??= new Uint32Array(BLOCK_SIZE))
    // Zero denotes an empty slot, positive codes a singleton, negative values the latest time of an expanded peer.
    const stored = codes[j]!
    const code = stored > 0 ? stored + block.base : stored
    const word = j >>> 5
    const mask = 1 << (j & 31)

    if (!code) {
      if (candidates && time >= cutoff) {
        // Strictly increasing fresh slots exclude re-entries. Ties and mixed
        // streams fall back to selection with full lexical comparison.
        if (
          (slot <= 65535 || candidates instanceof Uint32Array)
          && slot > lastInserted
          && time > newest
          && inserted < 128
          && inserted < candidates.length
          && (!inserted
            || time < Math.floor(singleton(lastInserted) / SLOT_COUNT))
        ) {
          if (!inserted) {
            headTime = time
          }

          candidates.copyWithin(inserted + 1, inserted)
          candidates[inserted++] = slot
          lastInserted = slot
        } else {
          candidates = undefined
        }
      }

      participants++
      block.active[word] = block.active[word]! | mask
      const single = encodeSingleInteraction(time, direction, kind)

      if (single !== undefined) {
        // Store a relative code around the first time in the block. Widen on distant dates.
        if (codes instanceof Uint32Array) {
          if (!block.hasBase) {
            block.base = single - 0x80000000
            block.hasBase = true
          }

          const relative = single - block.base

          if (relative > 0 && relative <= 0xffffffff) {
            codes[j] = relative

            return
          }
        } else {
          codes[j] = single

          return
        }
      }
    } else if (code > 0 && delta < 0) {
      participants--
      block.active[word] = block.active[word]! & ~mask
      codes[j] = 0

      return
    }

    // Expanded counters share a typed block. Outgoing and mention are derived from totals.
    if (codes instanceof Uint32Array) {
      const wide = new Float64Array(BLOCK_SIZE)

      for (const [i, relative] of codes.entries()) {
        if (relative) {
          wide[i] = relative + block.base
        }
      }

      block.codes = codes = wide
      block.base = 0
    }

    if (!code && Number.isSafeInteger(time * SLOT_COUNT + SLOT_COUNT - 1)) {
      codes[j] = encodeSingleInteraction(time, direction, kind)!

      return
    }

    if (code >= 0) {
      expanded++
    }

    candidates = undefined
    // Allocate groups of 128 counters so a lone repeated peer costs 1280 bytes.
    const groups = (block.counts ??= [])
    const group = j >>> 7
    const usage = (block.usage ??= new Uint8Array(8))

    if (code >= 0) {
      usage[group] = usage[group]! + 1
    }

    let counts = groups[group]

    if (!counts) {
      groups[group] = counts = spare ?? new Uint16Array(128 * 5)
      spare = undefined
    }

    const offset = (j & 127) * 5

    // Every category fits while the total fits. Uncached scans can exceed 65535 events per peer.
    if (
      delta > 0
      && counts[offset] === 65535
      && counts instanceof Uint16Array
    ) {
      groups[group] = counts = new Uint32Array(counts)
    }

    if (code > 0) {
      changeCounters(
        counts,
        offset,
        !!(code % 2),
        CIRCLE_INTERACTION_KINDS[Math.floor((code % SLOT_COUNT) / 2)]!,
        1,
      )
    }

    changeCounters(counts, offset, direction === 'incoming', kind, delta)
    const last = code > 0 ? Math.floor(code / SLOT_COUNT) : -code

    if (!counts[offset]) {
      codes[j] = 0
      block.active[word] = block.active[word]! & ~mask
      releaseCounters(block, group)
      dirty.delete(slot)
      participants--
    } else if (delta < 0 && last === time) {
      // Keep the slot expanded while its latest remaining interaction is unknown.
      dirty.add(slot)
      codes[j] = -1
    } else {
      codes[j] = -(delta > 0 ? Math.max(time, last) : last)

      if (delta < 0 && counts[offset] === 1 && !dirty.has(slot)) {
        collapseSingle(slot)
      }
    }
  }

  /**
   * Restore singleton selection once the last repeated event leaves a slot.
   * @param slot - Expanded slot with its exact latest timestamp restored.
   */
  function collapseSingle(slot: number) {
    const index = slot - 1
    const block = blocks[index >>> BLOCK_SHIFT]!
    const j = index & (BLOCK_SIZE - 1)
    const counts = block.counts![j >>> 7]!
    const offset = (j & 127) * 5

    if (counts[offset] !== 1) {
      return
    }

    const kind = counts[offset + 2]
      ? 'reply'
      : counts[offset + 3]
        ? 'quote'
        : counts[offset + 4]
          ? 'repost'
          : 'mention'
    const code = encodeSingleInteraction(
      -block.codes![j]!,
      counts[offset + 1] ? 'incoming' : 'outgoing',
      kind,
    )

    if (code === undefined) {
      return
    }

    block.codes![j] = code
    counts.fill(0, offset, offset + 5)
    releaseCounters(block, j >>> 7)
  }

  /**
   * Recycle one empty group across adjacent shifts without walking other blocks.
   * @param block - Block containing the retired peer.
   * @param group - Counter group within this block.
   */
  function releaseCounters(
    block: ReturnType<typeof createBlock>,
    group: number,
  ) {
    expanded--
    const usage = block.usage!

    usage[group] = usage[group]! - 1

    if (!usage[group]) {
      const counts = block.counts![group]

      if (counts instanceof Uint16Array) {
        spare = counts
      }

      block.counts![group] = undefined
    }
  }

  /**
   * @param visit - Consume singleton codes or the shared scratch row synchronously.
   */
  function forEach(
    visit: (value: InteractionPeer | number, slot: number) => void,
  ) {
    const peer = createInteractionPeer('', 0)

    for (const [b, block_] of blocks.entries()) {
      const block = block_!

      for (let word = 0; word < block.active.length; word++) {
        let bits = block.active[word]!

        while (bits) {
          const j = (word << 5) + 31 - Math.clz32(bits & -bits)

          bits &= bits - 1
          const slot = b * BLOCK_SIZE + j + 1
          const code = block.codes![j]!

          if (code > 0) {
            visit(code + block.base, slot)
            continue
          }

          const offset = (j & 127) * 5
          const counts = block.counts![j >>> 7]!

          peer.lastMs = -code
          peer.total = counts[offset]!
          peer.incoming = counts[offset + 1]!
          peer.outgoing = peer.total - peer.incoming
          peer.reply = counts[offset + 2]!
          peer.quote = counts[offset + 3]!
          peer.repost = counts[offset + 4]!
          peer.mention = peer.total - peer.reply - peer.quote - peer.repost
          visit(peer, slot)
        }
      }
    }
  }

  /**
   * @param slot - One-based slot from the candidate prefix.
   * @returns The current singleton code, or zero after leaving the window.
   */
  function singleton(slot: number) {
    const index = slot - 1
    const block = blocks[index >>> BLOCK_SHIFT]!
    const code = block.codes![index & (BLOCK_SIZE - 1)]!

    return code ? code + block.base : 0
  }

  /**
   * Compare fixed-width identifiers directly in their decimal columns. The
   * sentinel preserves leading zeroes. Mixed widths require lexical ordering.
   * @param a - Left one-based slot.
   * @param b - Right one-based slot.
   * @returns Negative if the left ID sorts first.
   */
  function compareIds(a: number, b: number) {
    const left = blocks[(a - 1) >>> BLOCK_SHIFT]!
    const right = blocks[(b - 1) >>> BLOCK_SHIFT]!
    const i = (a - 1) & (BLOCK_SIZE - 1)
    const j = (b - 1) & (BLOCK_SIZE - 1)
    const high = left.high?.[i] ?? 0
    const rHigh = right.high?.[j] ?? 0
    const h = high - rHigh
    const middle = left.middle?.[i] ?? left.commonMiddle
    const rMiddle = right.middle?.[j] ?? right.commonMiddle
    const m = middle - rMiddle

    // A common nonzero prefix also guarantees equal widths in a mixed table.
    if (idWidth > 0 || (!h && (high || (!m && middle)))) {
      return h || m || left.low[i]! - right.low[j]!
    }

    // The leading sentinel keeps an n-digit limb in [10^n, 2*10^n).
    // Equal widths differ by less than a factor of two, different widths by at least five.
    const x = high || middle || left.low[i]!
    const y = rHigh || rMiddle || right.low[j]!

    if (
      !!high === !!rHigh
      && (high || !!middle === !!rMiddle)
      && x < 2 * y
      && y < 2 * x
    ) {
      return h || m || left.low[i]! - right.low[j]!
    }

    // Align different widths into three nine-digit columns. Padding is on
    // the right so a shorter prefix sorts first even when the suffix is zero.
    const lScale = HEAD_SCALES[Math.clz32(x)]!
    const rScale = HEAD_SCALES[Math.clz32(y)]!
    const lFactor = 1e9 / lScale
    const rFactor = 1e9 / rScale
    const lTail = high ? middle : middle ? left.low[i]! : 0
    const rTail = rHigh ? rMiddle : rMiddle ? right.low[j]! : 0
    const leading =
      x * lFactor
      + Math.floor(lTail / lScale)
      - (y * rFactor + Math.floor(rTail / rScale))

    if (leading) {
      return leading
    }

    const lEnd = high ? left.low[i]! : 0
    const rEnd = rHigh ? right.low[j]! : 0
    const next =
      (lTail % lScale) * lFactor
      + Math.floor(lEnd / lScale)
      - ((rTail % rScale) * rFactor + Math.floor(rEnd / rScale))

    if (next) {
      return next
    }

    const last = (lEnd % lScale) * lFactor - (rEnd % rScale) * rFactor

    if (last) {
      return last
    }

    const lLimbs = high ? 2 : middle ? 1 : 0
    const rLimbs = rHigh ? 2 : rMiddle ? 1 : 0

    return lLimbs - rLimbs || lScale - rScale
  }

  /**
   * Retain only numeric slots in the heap. A small ordered reserve covers
   * successive removals without scanning every active peer for each picture.
   * @param count - Number of winners and replacements to keep.
   * @returns Slots in descending rank, including lexical tie breaking.
   */
  function rankSingles(count: number) {
    const heap = size <= 65535 ? new Uint16Array(count) : new Uint32Array(count)
    let length = 0
    const time = (slot: number) => Math.floor(singleton(slot) / SLOT_COUNT)
    const worse = (a: number, b: number) => {
      const diff = time(a) - time(b)

      return diff ? diff < 0 : compareIds(a, b) > 0
    }

    function sift(start: number) {
      const slot = heap[start]!
      let child = start * 2 + 1

      while (child < length) {
        if (child + 1 < length && worse(heap[child + 1]!, heap[child]!)) {
          child++
        }

        if (!worse(heap[child]!, slot)) {
          break
        }

        heap[start] = heap[child]!
        start = child
        child = start * 2 + 1
      }

      heap[start] = slot
    }

    let floor = 0

    // Walk numeric columns directly to avoid boxing a timestamp for each
    // rejected candidate passed to the generic visitor.
    for (let index = 0; index < size; index++) {
      const block = blocks[index >>> BLOCK_SHIFT]!

      // The cutoff only rises. A stale upper bound can cause extra work,
      // but equality must still participate in lexical tie breaking.
      if (!(index & (BLOCK_SIZE - 1)) && block.latest < floor) {
        index += BLOCK_SIZE - 1
        continue
      }

      // After compaction only blocks intersecting the new range have counters.
      const stored = block.codes?.[index & (BLOCK_SIZE - 1)]

      if (!stored) {
        continue
      }

      const slot = index + 1

      if (length < count) {
        heap[length++] = slot

        if (length === count) {
          for (let i = (length >>> 1) - 1; i >= 0; i--) {
            sift(i)
          }

          floor = time(heap[0]!)
        }

        continue
      }

      const current = Math.floor((stored + block.base) / SLOT_COUNT)

      if (
        current < floor
        || (current === floor && compareIds(heap[0]!, slot) <= 0)
      ) {
        continue
      }

      heap[0] = slot
      sift(0)
      floor = time(heap[0]!)
    }

    while (length > 1) {
      const last = heap[0]!

      heap[0] = heap[--length]!
      heap[length] = last
      sift(0)
    }

    return heap
  }

  /**
   * @param limit - Number of visible participants before presentation filters.
   * @param reusable - Whether adjacent dates can reuse this table.
   * @returns Detached winners without allocating objects for displaced candidates.
   */
  function singleRanking(limit: number, reusable: boolean) {
    const needed = Math.min(limit, participants)

    if (!needed) {
      return []
    }

    // Older arrivals cannot displace the retained prefix. A removed slot can
    // re-enter with an older time, so validate the cutoff again before reuse.
    let prefix = candidates

    if (prefix) {
      let available = 0

      for (const slot of prefix) {
        if (
          Math.floor(singleton(slot) / SLOT_COUNT) >= cutoff
          && ++available === needed
        ) {
          break
        }
      }

      if (available < needed) {
        prefix = undefined
      }
    }

    if (!prefix) {
      // Reserve one edge probe unless the caller already included replacements.
      prefix = rankSingles(
        Math.min(participants, needed + (reusable && needed <= 1000 ? 128 : 0)),
      )
      cutoff = Math.floor(singleton(prefix.at(-1)!) / SLOT_COUNT)
      candidates = reusable ? prefix : undefined
      newest = Math.floor(singleton(prefix[0]!) / SLOT_COUNT)
    } else if (inserted) {
      newest = headTime
    }

    lastInserted = size
    inserted = 0

    const ranking: InteractionPeer[] = []

    for (const slot of prefix) {
      const code = singleton(slot)

      if (!code || Math.floor(code / SLOT_COUNT) < cutoff) {
        continue
      }

      ranking.push(expandInteraction(getId(slot), code))

      if (ranking.length === needed) {
        break
      }
    }

    return ranking
  }

  /**
   * @param query - Filters applied after counting all active interactions.
   * @param capacity - Shared candidate limit before per-reader exclusions.
   * @param reusable - Keep a bounded candidate prefix for a versioned date window.
   * @returns A detached snapshot that survives subsequent changes to the window.
   */
  function finish(query: CircleQuery, capacity?: number, reusable = false) {
    const limit = capacity ?? query.limit ?? DEFAULT_CIRCLE_PARTICIPANT_LIMIT
    const excluded = new Set<string>(capacity ? undefined : query.excludedIds)
    const result =
      !expanded && !excluded.size && limit >= 500
        ? { mutual: 0, ranking: singleRanking(limit, reusable) }
        : selectInteractionRanking({ forEach }, limit, excluded, getId)

    return {
      totals: { ...totals },
      participants,
      ...result,
    }
  }

  /**
   * @returns Column and index bytes with an allowance for block headers.
   */
  function bytes() {
    return (
      slots.byteLength
      + (spare?.byteLength ?? 0)
      + (candidates?.byteLength ?? 0)
      + blocks.reduce(
        (sum, b) =>
          sum
          + (b.high?.byteLength ?? 0)
          + (b.middle?.byteLength ?? 0)
          + b.low.byteLength
          + (b.codes?.byteLength ?? 0)
          + b.active.byteLength
          + (b.usage ? 72 : 0)
          + (b.counts?.reduce(
            (sum, group) => sum + (group ? group.byteLength + 64 : 0),
            0,
          ) ?? 0)
          + 128,
        0,
      )
    )
  }

  return {
    intern,
    appendPage,
    /**
     * Keep small indexes and let GC reclaim larger ones on contained reads.
     * A later extension restores at most one block per lookup until growth.
     */
    releaseIndex() {
      if (slots.byteLength >= 128 * 1024) {
        released = new WeakRef(slots)
        slots = new Uint16Array(0)
      }
    },
    update,
    finish,
    dirty,
    collapseSingle,
    /**
     * Estimated retained bytes excluding event pages and the profile directory.
     */
    get bytes() {
      return bytes()
    },
    /**
     * Whether the previous publication released the counters to fit the budget.
     */
    get compacted() {
      return compacted
    },
    /**
     * Drop reconstructible indexes first. Preserve the dictionary for replay from event pages.
     * @param budget - Bytes available after accounting for all event columns.
     * @returns Whether the dictionary fits without dropping any events.
     */
    trim(budget: number) {
      if (bytes() <= budget) {
        return true
      }

      released = undefined
      spare = undefined
      slots = new Uint16Array(0)

      if (bytes() <= budget) {
        return true
      }

      for (const block of blocks) {
        block.counts = undefined
        block.usage = undefined
        block.codes = undefined
        block.active.fill(0)
        block.base = 0
        block.hasBase = false
      }

      candidates = undefined
      expanded = 0
      participants = 0
      Object.assign(totals, createInteractionCounts())
      compacted = true

      return bytes() <= budget
    },
    /**
     * @returns Whether the active slices must be counted from scratch.
     */
    beginReplay() {
      const reset = compacted

      compacted = false

      return reset
    },
    /**
     * @param slot - Expanded peer whose previous latest event left the range.
     * @param time - Candidate timestamp from a retained slice in milliseconds.
     */
    restoreLatest(slot: number, time: number) {
      const index = slot - 1
      const codes = blocks[index >>> BLOCK_SHIFT]!.codes!
      const j = index & (BLOCK_SIZE - 1)

      codes[j] = Math.min(codes[j]!, -time)
    },
  }
}
