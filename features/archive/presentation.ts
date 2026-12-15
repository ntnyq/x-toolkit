import { i18n } from '#i18n'
import type { Task } from '~/schemas/archive/model'

export function archivePhase({
  scan,
  download,
  counts,
}: Pick<Task, 'scan' | 'download' | 'counts'>) {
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

export function mediaCount(task: Pick<Task, 'counts'>) {
  return Object.values(task.counts).reduce((sum, n) => sum + n, 0)
}

export function archiveChoices<
  T extends
    | Task['source']
    | Task['options']['scope']['mode']
    | Task['options']['layout']
    | keyof Task['counts']
    | Task['options']['formats'][number]
    | 'allStates'
    | 'allFormats',
>(keys: readonly T[]) {
  return keys.map(value => ({
    value,
    label: i18n.t(`archive.${value}`),
  }))
}
