import * as v from 'valibot'

/**
 * Reject oversized files before decoding a monthly aggregate in memory.
 */
export const MAX_REPORT_BYTES = 2 * 1024 * 1024

/**
 * Isolate user-saved summaries in extension-page storage.
 */
const PREFIX = 'visibility:v1:'

/**
 * X may serialize aggregate counts as decimal strings.
 */
const CountSchema = v.pipe(
  v.union([
    v.number(),
    v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number)),
  ]),
  v.safeInteger(),
  v.minValue(0),
)

/**
 * Common fields from X's downloadable Under the Hood report.
 * Only these explanatory strings and counts are retained.
 */
const LabelSchema = v.object({
  label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(180)),
  about: v.optional(v.pipe(v.string(), v.maxLength(4096))),
  effect: v.optional(v.pipe(v.string(), v.maxLength(4096))),
})

/**
 * Month boundaries in the UTC calendar.
 */
const DateSchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(
    date =>
      Number.isFinite(Date.parse(date))
      && new Date(date).toISOString().startsWith(date),
  ),
)

/**
 * Validate downloaded JSON and strip unneeded fields including individual post IDs.
 */
export const ReportSchema = v.pipe(
  v.object({
    period: v.object({ startDate: DateSchema, endDate: DateSchema }),
    postCount: CountSchema,
    accountLabels: v.pipe(
      v.array(
        v.object({
          ...LabelSchema.entries,
          days: v.pipe(CountSchema, v.maxValue(31)),
        }),
      ),
      v.maxLength(500),
    ),
    postLabels: v.pipe(
      v.array(v.object({ ...LabelSchema.entries, posts: CountSchema })),
      v.maxLength(500),
    ),
  }),
  v.check(({ period, accountLabels, postLabels, postCount }) => {
    const { startDate, endDate } = period
    const dayCount =
      (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1

    return (
      startDate.slice(0, 7) === endDate.slice(0, 7)
      && dayCount > 0
      && accountLabels.every(row => row.days <= dayCount)
      && postLabels.every(row => row.posts <= postCount)
    )
  }),
)

/**
 * Validated monthly aggregates for the report view.
 */
export type Report = v.InferOutput<typeof ReportSchema>

/**
 * Reports omit an account identifier. Group months only by an explicit local alias.
 */
const EntrySchema = v.object({
  alias: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)),
  report: ReportSchema,
})

/**
 * Derive a stable key so a repeated month cannot create duplicate history.
 *
 * @param entry - Validated alias and report.
 * @returns Key scoped to one alias and month.
 */
export function getReportKey(entry: v.InferOutput<typeof EntrySchema>) {
  return (
    PREFIX
    + JSON.stringify([entry.alias, entry.report.period.startDate.slice(0, 7)])
  )
}

/**
 * Read only valid summaries, ignoring individual damaged entries.
 *
 * @param storage - Local storage owned by the extension page.
 * @returns Reports ordered by most recent month first.
 */
export function readHistory(storage: Storage) {
  const entries: v.InferOutput<typeof EntrySchema>[] = []

  for (const key of Object.keys(storage)) {
    if (!key.startsWith(PREFIX)) {
      continue
    }

    try {
      const entry = v.parse(
        EntrySchema,
        JSON.parse(storage.getItem(key) ?? 'null'),
      )

      if (getReportKey(entry) === key) {
        entries.push(entry)
      }
    } catch {
      continue
    }
  }

  return entries.sort((a, b) =>
    b.report.period.startDate.localeCompare(a.report.period.startDate),
  )
}

/**
 * Compare account days separately from post counts, including labels that disappeared.
 *
 * @param report - Selected month.
 * @param previous - Earlier month for the same alias, if available.
 * @returns Label rows with independent counts for each period.
 */
export function compareReports(report: Report, previous?: Report) {
  const rows = (source: Report) => [
    ...source.accountLabels.map(row => ({
      ...row,
      kind: 'days' as const,
      count: row.days,
    })),
    ...source.postLabels.map(row => ({
      ...row,
      kind: 'posts' as const,
      count: row.posts,
    })),
  ]
  const byLabel = (source?: Report) =>
    new Map(
      (source ? rows(source) : []).map(row => [
        `${row.kind}/${row.label}`,
        row,
      ]),
    )
  const current = byLabel(report)
  const earlier = byLabel(previous)

  return [...new Map([...current, ...earlier])].map(([id, fallback]) => {
    const row = current.get(id)
    const prior = earlier.get(id)

    return {
      ...(row ?? fallback),
      id,
      count: row?.count ?? 0,
      previous: prior?.count ?? 0,
    }
  })
}

/**
 * Group common X label codes for localized guidance. Exact effects stay visible.
 *
 * @param label - Original account or post label.
 * @returns Translation key for the matching category.
 */
export function getLabelHint(label: string) {
  const code = label.replaceAll('_', '').toLowerCase()

  if (code.startsWith('nsfw') || code === 'softnsfw') {
    return 'visibility.adult'
  }

  if (code === 'donotamplify' || code === 'pdna') {
    return 'visibility.amplify'
  }

  if (code === 'spamhighrecall') {
    return 'visibility.spamRisk'
  }

  if (code === 'spam') {
    return 'visibility.spam'
  }

  if (code === 'maliciousurl') {
    return 'visibility.link'
  }

  if (code.startsWith('fosnr') || code.startsWith('abusive')) {
    return 'visibility.abuse'
  }

  if (code.startsWith('legalrequest') || code.startsWith('dmca')) {
    return 'visibility.legal'
  }

  if (code === 'readonly') {
    return 'visibility.readonly'
  }

  if (code === 'compromised') {
    return 'visibility.compromised'
  }

  if (code.startsWith('impersonation')) {
    return 'visibility.impersonation'
  }

  if (code.startsWith('goreandviolence')) {
    return 'visibility.violence'
  }

  return 'visibility.other'
}
