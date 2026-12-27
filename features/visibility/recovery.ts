import * as v from 'valibot'
import { CheckSchema } from './checks'
import { LOCAL_WINDOW_MS, MAX_LOCAL_CHECKS } from './local'
import { getParents, SnapshotSchema } from './profile'
import type { Check, Results } from './checks'
import type { LocalObservation } from './local'

/**
 * One local recovery record per browser-issued profile tab.
 */
export const RECOVERY_PREFIX = 'visibilityRecovery:'

/**
 * Manual tabs may be waiting for their first validated observation.
 */
const RunSchema = v.object({
  tabId: v.pipe(v.number(), v.safeInteger()),
  kind: v.picklist(['thread', 'search']),
  target: v.pipe(v.string(), v.maxLength(30)),
  check: v.optional(CheckSchema),
  closed: v.optional(v.boolean()),
})

/**
 * Store only the profile baseline and explicitly requested checks.
 */
const RecoverySchema = v.object({
  at: v.pipe(v.number(), v.safeInteger()),
  windowId: v.pipe(v.number(), v.safeInteger()),
  snapshot: SnapshotSchema,
  runs: v.pipe(v.array(RunSchema), v.maxLength(MAX_LOCAL_CHECKS)),
  rows: v.optional(
    v.pipe(
      v.array(
        v.object({
          tabId: v.pipe(v.number(), v.safeInteger()),
          at: v.pipe(v.number(), v.safeInteger()),
          check: CheckSchema,
        }),
      ),
      v.maxLength(MAX_LOCAL_CHECKS),
    ),
  ),
})

/**
 * Validated report data without API credentials or API results.
 */
export type Recovery = v.InferOutput<typeof RecoverySchema>

/**
 * Strip reply excerpts and authors while keeping source labels for comparisons.
 *
 * @param report - Latest report requested by the user.
 * @returns A bounded plain object suitable for extension storage.
 */
export function createRecovery(report: Recovery) {
  const saved = v.parse(RecoverySchema, {
    ...report,
    rows: report.rows?.slice(0, MAX_LOCAL_CHECKS),
  })

  for (const { check } of [...saved.runs, ...(saved.rows ?? [])]) {
    if (check?.kind !== 'thread') {
      continue
    }

    for (const result of [check.initial, check.relevance, check.recency]) {
      if (result?.previews) {
        result.previews = result.previews.map(({ id, source }) => ({
          id,
          source,
        }))
      }
    }
  }

  return saved
}

/**
 * Reject stale records even when an alarm was delayed by browser suspension.
 *
 * @param data - Untrusted storage value.
 * @param windowId - Window containing both the report and its source.
 * @param now - Current time in milliseconds.
 * @returns The report for this window with unexpired local observations.
 */
export function readRecovery(
  data: unknown,
  windowId: number,
  now = Date.now(),
) {
  const parsed = v.safeParse(RecoverySchema, data)

  if (!parsed.success) {
    return
  }

  const report = parsed.output

  if (
    report.windowId !== windowId
    || report.at > now
    || now - report.at >= LOCAL_WINDOW_MS
  ) {
    return
  }

  report.rows = report.rows?.filter(
    ({ at }) => at <= now && now - at < LOCAL_WINDOW_MS,
  )

  return report
}

/**
 * Keep a whole saved ranking while X replays earlier pages after a reload.
 * A terminal response, a changed total or a restriction supersedes it even
 * when fewer replies remain. Never append an old tail to a new ranking.
 *
 * @param current - Cumulative results from the reconnected document.
 * @param saved - Last saved results for this sort and viewer.
 * @returns One intact list with its own sources and pagination evidence.
 */
function resolveReplyList(current?: Results, saved?: Results) {
  if (!current || !saved) {
    return current ?? saved
  }

  const info = current.diagnostics

  if (
    info?.pagination === 'more'
    && !info.scrolled
    && !current.complete
    && !current.countMatched
    && !info.issues.length
    && info.expected === saved.diagnostics?.expected
    && current.ids.length < saved.ids.length
  ) {
    return saved
  }

  return current
}

/**
 * Restore both rankings independently for the original tab and viewer.
 *
 * @param check - Current observation from the same browser tab.
 * @param previous - Last observation for this tab and target.
 * @returns A single viewer's loaded lists.
 */
export function restoreSorts(check: Check, previous?: Check): Check {
  if (
    check.kind !== 'thread'
    || previous?.kind !== 'thread'
    || check.target !== previous.target
    || !check.viewer
    || check.viewer.viewerId !== previous.viewer?.viewerId
  ) {
    return check
  }

  return {
    ...check,
    relevance: resolveReplyList(check.relevance, previous.relevance),
    recency: resolveReplyList(check.recency, previous.recency),
  }
}

/**
 * Update the local scan and any matching manual run before the report reads X.
 *
 * @param report - Unexpired profile baseline in the sender's window.
 * @param entry - Validated observation with browser-issued tab ID and local time.
 * @returns A redacted report when the thread belongs to this sample.
 */
export function captureReply(report: Recovery, entry: LocalObservation) {
  const { check, tabId, at } = entry

  if (
    check.kind !== 'thread'
    || report.snapshot.signals.protected
    || !getParents(report.snapshot.signals.samples).includes(check.target)
  ) {
    return
  }

  const rows = report.rows ?? []
  const previous = rows.find(
    row =>
      row.tabId === tabId
      && row.check.kind === 'thread'
      && row.check.target === check.target
      && row.check.viewer?.viewerId === check.viewer?.viewerId,
  )

  if (previous && previous.at > at) {
    return
  }

  const runs = report.runs.map(run => {
    if (
      run.tabId !== tabId
      || run.kind !== 'thread'
      || run.target !== check.target
      || (run.check?.viewer
        && run.check.viewer.viewerId !== check.viewer?.viewerId)
    ) {
      return run
    }

    return {
      ...run,
      closed: false,
      check: restoreSorts(check, run.check),
    }
  })

  return createRecovery({
    ...report,
    // Replies from different tabs can arrive out of order. Keep the newest
    // deadline and rank observations before enforcing the storage limit.
    at: Math.max(report.at, at),
    runs,
    rows: [
      { ...entry, check: restoreSorts(check, previous?.check) },
      ...rows.filter(
        row =>
          row !== previous
          && (!check.viewer
            || !!row.check.viewer
            || row.tabId !== tabId
            || row.check.kind !== 'thread'
            || row.check.target !== check.target),
      ),
    ].sort((a, b) => b.at - a.at),
  })
}

/**
 * Keep pages that arrived during a one-click scan. An explicit clear bypasses
 * this merge, while an empty scan can still remove older disconnected tabs.
 *
 * @param saved - Latest rows inside the storage lock.
 * @param rows - Results read from live tabs.
 * @param startedAt - Local start time of the scan in milliseconds.
 * @returns Newest observation per tab, target and viewer.
 */
export function mergeScanRows(
  saved: LocalObservation[],
  rows: LocalObservation[],
  startedAt: number,
) {
  const pending = saved.filter(
    ({ at, check }) => check.kind === 'thread' && at >= startedAt,
  )
  const merged = rows.map(row => {
    const index = pending.findIndex(
      item =>
        item.tabId === row.tabId
        && item.check.kind === row.check.kind
        && item.check.target === row.check.target
        && item.check.viewer?.viewerId === row.check.viewer?.viewerId,
    )

    if (index === -1) {
      return row
    }

    const [entry] = pending.splice(index, 1)

    return entry && entry.at >= row.at ? entry : row
  })

  return [...pending, ...merged].sort((a, b) => b.at - a.at)
}
