import * as v from 'valibot'
import {
  ArchiveSettingsSchema,
  ArchiveTaskSchema,
} from '~/schemas/archive/model'
import { getDateBounds } from './archiveFilter'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import type { ArchiveTask } from '~/schemas/archive/model'

/**
 * Creates a validated scan with a snapshot of download settings and time bounds.
 *
 * @param request - Source, account and selected archive options.
 * @param preferences - Current download settings to validate and retain.
 * @param previous - Completed scan required for incremental collection.
 * @returns A new task with separate task and run IDs and empty status counters.
 */
export function createTask(
  request: Extract<ArchiveRequest, { type: typeof ARCHIVE_MESSAGES.create }>,
  preferences: unknown,
  previous?: ArchiveTask,
) {
  const { source, profile, options, tabId, budget, fingerprint } = request
  const { scope } = options

  if (
    scope.mode === 'incremental'
    && (!previous
      || previous.id !== scope.previousTaskId
      || previous.profile.userId !== profile.userId
      || previous.source !== source
      || previous.scan !== 'completed')
  ) {
    throw new Error('invalid')
  }

  const settings = v.parse(ArchiveSettingsSchema, preferences)
  const now = Date.now()
  const bounds = getDateBounds(scope)
  const same =
    previous
    && options.kinds.every(kind => previous.options.kinds.includes(kind))
    && options.formats.every(format =>
      previous.options.formats.includes(format),
    )
    && (!options.text || previous.options.text)
  // Reuse compatible, completed downloads with a 24-hour overlap at the latest post.
  const since =
    same
    && previous?.checkpoint.latest
    && !previous.counts.failed
    && !previous.counts.unavailable
    && !previous.counts.review
    && previous.download === 'completed'
    && previous.settings.quality === settings.quality
    && previous.settings.gifDownloadFormat === settings.gifDownloadFormat
      ? Date.parse(previous.checkpoint.latest) - 86400000
      : 0

  return v.parse(ArchiveTaskSchema, {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    run: crypto.randomUUID(),
    source,
    profile,
    options,
    tabId,
    scan: 'scanning',
    download: options.stream ? 'downloading' : 'pending',
    reason: 'running',
    settings,
    created: now,
    updated: now,
    bytes: 0,
    counts: {
      waiting: 0,
      queued: 0,
      excluded: 0,
      skipped: 0,
      failed: 0,
      unavailable: 0,
      saved: 0,
      review: 0,
      duplicate: 0,
    },
    checkpoint: {
      position: 0,
      undated: 0,
      seen: [],
      used: 0,
      windows: 0,
      budget,
      after: Math.max(since, bounds.after),
      // Use a whole-second cutoff at least 30 seconds behind the current time.
      before: Math.min(bounds.before, Math.floor(now / 1000) * 1000 - 30000),
      fingerprint,
    },
  })
}
