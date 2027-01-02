import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import type { planMedia } from './media'

/**
 * Preview rows deduplicated by output identity.
 */
type MediaItems = ReturnType<typeof planMedia>['items']

/**
 * Count each output under its media kind before filtering.
 * @param items - Unique planned outputs.
 * @returns Counts for the format checkboxes.
 */
export function countMediaKinds(items: MediaItems) {
  const counts = new Map<string, number>()

  for (const item of items) {
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  }

  return counts
}

/**
 * Compute independent warnings and totals for a confirmed selection.
 * @param items - Selected outputs only.
 * @returns Completion, missing source, manual and permission counts.
 */
export function summarizeSelection(items: MediaItems) {
  let complete = 0
  let unavailable = 0
  let manual = 0
  let needsImagePermission = false

  for (const item of items) {
    if (item.link?.state === DOWNLOAD_STATES.complete) {
      complete++
    } else if (!item.request && !item.manual) {
      unavailable++
    }

    if (item.manual) {
      manual++
    }

    if (item.link?.needsImagePermission) {
      needsImagePermission = true
    }
  }

  return {
    complete,
    unavailable,
    manual,
    needsImagePermission,
  }
}

/**
 * One bit per one-based attachment index, including alternate output formats.
 * Stored bookmarks allow at most seventeen attachments.
 * @param masks - Accumulated completion bits by post.
 * @param postId - Post owning the completed transfer.
 * @param index - One-based position within that post.
 * @returns Whether this attachment was newly counted.
 */
export function markSavedAttachment(
  masks: Map<string, number>,
  postId: string,
  index: number,
) {
  const previous = masks.get(postId) ?? 0
  const next = previous | (1 << (index - 1))

  if (previous === next) {
    return false
  }

  masks.set(postId, next)

  return true
}

/**
 * @param masks - Unique saved attachments for each post.
 * @param previous - Last published counts for reactive identity comparison.
 * @returns Stable counts when all visible totals are unchanged.
 */
export function getSavedCounts(
  masks: Map<string, number>,
  previous?: Map<string, number>,
) {
  const saved = new Map<string, number>()
  let unchanged = previous?.size === masks.size

  for (const [id, mask] of masks) {
    let count = 0

    // Clear one set bit for each distinct saved attachment.
    for (let bits = mask; bits; bits &= bits - 1) {
      count++
    }

    saved.set(id, count)

    if (unchanged && previous?.get(id) !== count) {
      unchanged = false
    }
  }

  return unchanged && previous ? previous : saved
}
