import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { CircleDatabaseSchema } from './database'
import type { createRankingTable } from './rankingTable'

/**
 * At most 512 KiB of timestamps per retained projection.
 */
const MAX_WINDOW_EVENTS = 65536

/**
 * Include column buffers, page overhead and estimated object overhead.
 * Charge retained directories against the same projection budget.
 */
const MAX_WINDOW_BYTES = 1536 * 1024

/**
 * Leave room for the directory and typed array wrappers before retaining a large hash index.
 */
const WINDOW_OVERHEAD_BYTES = 128 * 1024

/**
 * Keep complete event columns and active half-open slices for adjacent queries.
 * @param range - Initial scanned bounds.
 * @returns An exclusive mutable projection, discarded on overflow or aborted reads.
 */
export function createRankingWindow(range: CircleQuery['range']) {
  const bounds = { ...range }
  const pages = new Map<
    string,
    {
      ids: Uint16Array | Uint32Array
      times: Float64Array | Uint32Array | Uint16Array
      /**
       * First slot when the page contains consecutive new participants.
       */
      firstSlot?: number
      /**
       * Difference in milliseconds between regularly spaced events.
       */
      intervalMs?: number
      base: number
      /**
       * Original row count when either column can be represented implicitly.
       */
      length?: number
      begin: number
      end: number
    }[]
  >()
  let remaining = MAX_WINDOW_EVENTS
  let bytes = 0
  let extended = false
  let directoryBytes = 0
  // Only streams with new pages can have a fragmented tail.
  const pending = new Set<string>()

  /**
   * Combine fully active neighbors after selection, up to one edge probe.
   * @param prefix - Direction and interaction kind receiving a new page.
   */
  function mergeTail(prefix: string) {
    const group = pages.get(prefix)!
    const a = group.at(-2)
    const b = group.at(-1)!

    if (
      !a
      || a.length
      || b.length
      || a.begin
      || b.begin
      || a.end !== a.ids.length
      || b.end !== b.ids.length
      || a.end + b.end > 128
      || !(a.ids instanceof Uint16Array)
      || !(b.ids instanceof Uint16Array)
      || a.times instanceof Float64Array
      || b.times instanceof Float64Array
    ) {
      return
    }

    const [newer, older] = a.base >= b.base ? [a, b] : [b, a]

    // Preserve descending order for binary search and latest-event repair.
    if (
      newer.base < older.base + older.times[0]!
      || newer.base + newer.times[0]! - older.base > 0xffffffff
    ) {
      return
    }

    const end = a.end + b.end
    const ids = new Uint16Array(end)
    const span = newer.base + newer.times[0]! - older.base
    const times = span <= 65535 ? new Uint16Array(end) : new Uint32Array(end)

    ids.set(newer.ids)
    ids.set(older.ids, newer.end)
    times.set(older.times, newer.end)

    for (let i = 0; i < newer.end; i++) {
      times[i] = newer.times[i]! + newer.base - older.base
    }

    group.pop()
    group[group.length - 1] = { ids, times, begin: 0, end, base: older.base }
    bytes += times.byteLength - a.times.byteLength - b.times.byteLength - 256
  }

  let table: ReturnType<typeof createRankingTable> | undefined
  const profiles = new Map<
    string,
    CircleDatabaseSchema['profiles']['value'] | undefined
  >()

  // Isolate replacements so a full picture does not double its hash table
  // capacity when crossing 1024 entries.
  const replacements = new Map<
    string,
    CircleDatabaseSchema['profiles']['value'] | undefined
  >()

  let metadata:
    | {
        owner: CircleDatabaseSchema['profiles']['value'] | undefined
        runs: CircleDatabaseSchema['runs']['value'][]
      }
    | undefined

  function discard() {
    pending.clear()
    metadata = undefined
    remaining = -1
    table = undefined
    pages.clear()
    profiles.clear()
    replacements.clear()
  }

  return {
    range: bounds,
    pages,
    profiles,
    replacements,
    discard,
    /**
     * Estimated directory size including replacement profiles and misses.
     */
    get directoryBytes() {
      return directoryBytes
    },
    /**
     * @param size - Directory estimate after a batch of new or replaced profiles.
     */
    accountProfiles(size: number) {
      directoryBytes = size

      if (
        size > WINDOW_OVERHEAD_BYTES
        && table
        && !table.trim(MAX_WINDOW_BYTES - size - bytes)
      ) {
        discard()
      }
    },
    /**
     * Checkpoints and owner share the window's writer generation and deadline.
     */
    get metadata() {
      return metadata
    },
    /**
     * Reuse only within the same account and writer generation.
     */
    set metadata(value: typeof metadata) {
      metadata = value
    },
    /**
     * Event slots left in the event budget, or -1 for discarded projections.
     */
    get remaining() {
      return remaining
    },
    /**
     * Aggregate from a complete scan only.
     */
    get table() {
      return table
    },
    /**
     * @param next - Complete aggregate after the result has been detached from mutable counters.
     * @param requested - Requested interval overlapping the existing projection.
     * @param speculative - Keep speculative coverage separate from user-driven expansion.
     */
    publish(
      next: ReturnType<typeof createRankingTable>,
      requested: CircleQuery['range'],
      speculative = false,
    ) {
      // A contained replay only needs slot numbers. Release a large index
      // once, then keep the rebuilt index if this window starts expanding.
      if (table === next && !extended && !speculative) {
        if (
          requested.startMs < bounds.startMs
          || requested.endMs > bounds.endMs
        ) {
          extended = true
        } else {
          next.releaseIndex()
        }
      }

      for (const prefix of pending) {
        mergeTail(prefix)
      }

      pending.clear()

      if (
        remaining < 0
        || !next.trim(
          MAX_WINDOW_BYTES
            - Math.max(WINDOW_OVERHEAD_BYTES, directoryBytes)
            - bytes,
        )
      ) {
        discard()

        return
      }

      table = next
      bounds.startMs = Math.min(bounds.startMs, requested.startMs)
      bounds.endMs = Math.max(bounds.endMs, requested.endMs)
    },
    /**
     * Replace regular columns by their exact progression after decoding.
     * @param prefix - Stream whose last page was just filled.
     */
    compactPage(prefix: string) {
      const page = pages.get(prefix)?.at(-1)

      // Keep edge probes explicit so mergeTail can combine small pages.
      if (!page || page.end < 256 || page.length) {
        return
      }

      const { ids, times, end } = page
      const first = ids[0]!

      if (
        first
        && ids[end - 1] === first + end - 1
        && ids.every((slot, i) => slot === first + i)
      ) {
        page.length = end
        page.firstSlot = first
        bytes -= ids.byteLength
        page.ids = new Uint16Array(0)
      }

      const step = times[0]! - times[1]!

      if (
        times[end - 1] === 0
        && times[0] === step * (end - 1)
        && times.every((time, i) => time === step * (end - 1 - i))
      ) {
        page.length = end
        page.intervalMs = step
        bytes -= times.byteLength
        page.times = new Uint16Array(0)
      }
    },
    /**
     * @param prefix - Owner, direction and interaction kind.
     * @param size - Number of keys returned by the current request.
     * @param oldest - Oldest key time in the descending page.
     * @param newest - Newest key time in the descending page.
     * @returns Columns for a newly exposed page within the retention budget.
     */
    capture(prefix: string, size: number, oldest = 0, newest = Infinity) {
      if (remaining < 0) {
        return
      }

      // Charge the actual event count and account for page headers separately.
      remaining -= size
      // Use exact millisecond offsets on pages spanning less than 2^32 ms.
      const compact = newest - oldest <= 0xffffffff
      const narrow = newest - oldest <= 65535

      // Only the final page can address slot 65536. Reserve 256 bytes for each page header.
      bytes +=
        size * ((remaining === 0 ? 4 : 2) + (narrow ? 2 : compact ? 4 : 8))
        + 256

      if (remaining < 0 || bytes > MAX_WINDOW_BYTES) {
        // Other streams may still be replaying the old projection.
        if (table) {
          remaining = -1
        } else {
          discard()
        }

        return
      }

      const page = {
        ids: remaining === 0 ? new Uint32Array(size) : new Uint16Array(size),
        base: compact ? oldest : 0,
        times: narrow
          ? new Uint16Array(size)
          : compact
            ? new Uint32Array(size)
            : new Float64Array(size),
        begin: 0,
        end: size,
      }
      const group = pages.get(prefix)

      if (group) {
        group.push(page)

        if (size < 128) {
          pending.add(prefix)
        }
      } else {
        pages.set(prefix, [page])
      }

      return page
    },
  }
}
