import { i18n } from '#i18n'
import type { ArchiveSource, ArchiveTask } from '~/schemas/archive/model'

/**
 * Derives one display phase from scan state, download state and unresolved media.
 *
 * @param task - Archive state to summarize for display.
 * @param task.scan - Current post collection state.
 * @param task.download - Current download state.
 * @param task.counts - Media totals grouped by status.
 */
export function getArchivePhase({
  scan,
  download,
  counts,
}: Pick<ArchiveTask, 'scan' | 'download' | 'counts'>) {
  if (scan === 'cancelled' || download === 'cancelled') {
    return 'cancelled'
  }

  if (
    download === 'downloading'
    && (scan === 'completed' || counts.queued || counts.waiting)
  ) {
    return 'downloading'
  }

  if (download === 'paused') {
    return 'paused'
  }

  if (scan === 'paused') {
    return 'scanPaused'
  }

  if (scan === 'scanning') {
    return 'scanning'
  }

  if (
    counts.failed
    || counts.review
    || counts.duplicate
    || counts.unavailable
  ) {
    return 'attention'
  }

  if (counts.waiting || (counts.excluded && download === 'pending')) {
    return 'ready'
  }

  return 'done'
}

/**
 * Counts all media records, including excluded and previously saved items.
 *
 * @param task - Archive snapshot containing the per-status counts.
 */
export function getMediaCount(task: Pick<ArchiveTask, 'counts'>) {
  return Object.values(task.counts).reduce((sum, n) => sum + n, 0)
}

/**
 * Pairs archive option keys with localized labels in the supplied order.
 *
 * @template T - Allowed archive keys preserved as the option values.
 * @param keys - Option keys in display order.
 */
export function getArchiveChoices<
  T extends
    | ArchiveSource
    | ArchiveTask['options']['scope']['mode']
    | ArchiveTask['options']['layout']
    | keyof ArchiveTask['counts']
    | ArchiveTask['options']['formats'][number]
    | 'allStates'
    | 'allFormats',
>(keys: readonly T[]) {
  return keys.map(value => ({
    value,
    label: i18n.t(`archive.${value}`),
  }))
}
