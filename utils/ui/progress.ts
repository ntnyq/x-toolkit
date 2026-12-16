import { clamp } from '@ntnyq/utils'

/**
 * Converts segment or frame counts to a bounded percentage.
 *
 * @param completed - Number of processed units.
 * @param total - Expected units, when known.
 * @returns Null for an indeterminate task.
 */
export function getProgressPercent(completed: number, total?: number) {
  if (
    !total
    || total < 0
    || !Number.isFinite(total)
    || !Number.isFinite(completed)
  ) {
    return null
  }

  return clamp((completed / total) * 100, 0, 100)
}
