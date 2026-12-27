import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'

/**
 * Fragment used only on explicitly opened checks. X receives no fragment in HTTP requests.
 */
export const CHECK_FRAGMENT = '#xtk-visibility'

/**
 * Bound observations to a small number of pages even on viral threads.
 */
export const MAX_RESULTS = 500

/**
 * Bounded evidence retained across pages without storing X cursor values.
 */
const DiagnosticsSchema = v.object({
  expected: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  pagination: v.picklist(['more', 'end', 'endWithCursor', 'unknown']),
  nested: v.boolean(),
  scrolled: v.optional(v.boolean()),
  issues: v.pipe(
    v.array(
      v.picklist([
        'gap',
        'branch',
        'missingParent',
        'restricted',
        'unreadable',
        'otherCursor',
        'module',
        'limit',
      ]),
    ),
    v.maxLength(8),
  ),
})

/**
 * Reasons a page cannot establish full coverage.
 */
export type ReplyIssue = v.InferOutput<
  typeof DiagnosticsSchema
>['issues'][number]

/**
 * A short public excerpt and the list where this direct reply first appeared.
 */
const ReplyPreviewSchema = v.object({
  id: PostIdSchema,
  author: v.optional(AuthorSchema),
  excerpt: v.optional(v.pipe(v.string(), v.maxLength(241))),
  source: v.picklist(['mainList', 'spamSection', 'unknownSource']),
})

/**
 * Metadata retained in memory only while comparing observed reply lists.
 */
export type ReplyPreview = v.InferOutput<typeof ReplyPreviewSchema>

/**
 * Ordered direct results with separate evidence of reaching the end.
 */
const ResultsSchema = v.object({
  ids: v.pipe(v.array(PostIdSchema), v.maxLength(MAX_RESULTS)),
  complete: v.boolean(),
  // A matching count supports observed positions even if X retains a cursor.
  countMatched: v.optional(v.boolean()),
  diagnostics: v.optional(DiagnosticsSchema),
  previews: v.optional(
    v.pipe(v.array(ReplyPreviewSchema), v.maxLength(MAX_RESULTS)),
  ),
})

/**
 * Evidence collected within a single X document and viewer.
 */
export const CheckSchema = v.variant('kind', [
  v.object({
    kind: v.literal('search'),
    target: AuthorSchema,
    viewer: v.optional(ViewerSchema),
    suggested: v.optional(v.boolean()),
    latest: v.optional(ResultsSchema),
  }),
  v.object({
    kind: v.literal('thread'),
    target: PostIdSchema,
    viewer: v.optional(ViewerSchema),
    updatedSort: v.optional(v.picklist(['relevance', 'recency'])),
    initial: v.optional(ResultsSchema),
    relevance: v.optional(ResultsSchema),
    recency: v.optional(ResultsSchema),
  }),
])

/**
 * One search or one parent conversation.
 */
export type Check = v.InferOutput<typeof CheckSchema>

/**
 * One result set in X display order.
 */
export type Results = v.InferOutput<typeof ResultsSchema>

/**
 * Resolve only marked Latest searches and direct post pages.
 *
 * @param href - Initial X document URL.
 * @returns A new empty observation for the requested target.
 */
export function getCheck(href: unknown): Check | undefined {
  if (!isXUrl(href)) {
    return
  }

  const url = new URL(href)

  if (url.hash !== CHECK_FRAGMENT) {
    return
  }

  const target = /^from:(\w{1,30})$/i.exec(url.searchParams.get('q') ?? '')?.[1]

  if (
    url.pathname === '/search'
    && url.searchParams.get('f') === 'live'
    && target
  ) {
    return {
      kind: 'search',
      target: target.toLowerCase(),
    }
  }

  const post = extractPostIdFromUrl(href)

  if (post && /^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(url.pathname)) {
    return {
      kind: 'thread',
      target: post,
    }
  }
}

/**
 * Preserve one-based positions in the original list when filtering shared IDs.
 *
 * @param source - Direct replies in display order, deduplicated by the observer.
 * @param other - Direct replies observed in the alternate sort.
 * @returns Only replies absent from the alternate list, in source order.
 */
function getExclusiveReplies(source: Set<string>, other: Set<string>) {
  const replies = []
  let rank = 0

  for (const id of source) {
    rank++

    if (!other.has(id)) {
      replies.push({ id, rank })
    }
  }

  return replies
}

/**
 * Compare unique direct replies in the same viewer's two lists.
 *
 * @param check - Parent observation, possibly missing a sort.
 * @returns Exclusive replies, their counts and the shared rank coverage decision.
 */
export function getReplyCoverage(check: Extract<Check, { kind: 'thread' }>) {
  const { relevance, recency } = check

  if (!relevance || !recency) {
    return
  }

  const relevant = new Set(relevance.ids)
  const recent = new Set(recency.ids)
  const exclusive = {
    relevance: getExclusiveReplies(relevant, recent),
    recency: getExclusiveReplies(recent, relevant),
  }
  const different =
    exclusive.relevance.length > 0 || exclusive.recency.length > 0

  return {
    scrolledDifferent: !!(
      relevance.diagnostics?.scrolled
      && recency.diagnostics?.scrolled
      && different
    ),
    exclusive,
    relevance: exclusive.relevance.length,
    recency: exclusive.recency.length,
    covered: !!(
      (relevance.complete || relevance.countMatched)
      && (recency.complete || recency.countMatched)
      && !different
    ),
  }
}

/**
 * Count original differences by source and filter each sort independently.
 * A shared ID can belong to the main list in one sort and a fold in the other.
 *
 * @param result - One sort's direct replies and first observed sources.
 * @param exclusive - IDs unique to this sort before excluding folded replies.
 * @returns Source counts and deduplicated IDs outside confirmed folds.
 */
function summarizeReplySources(result: Results, exclusive: { id: string }[]) {
  const sources = new Map(result.previews?.map(item => [item.id, item.source]))
  const counts = { mainList: 0, spamSection: 0, unknownSource: 0 }

  for (const { id } of exclusive) {
    counts[sources.get(id) ?? 'unknownSource']++
  }

  const retained = new Set(
    result.ids.filter(id => sources.get(id) !== 'spamSection'),
  )

  return {
    counts,
    retained,
  }
}

/**
 * Compare the loaded lists for diagnostics only. Ranking and absence checks
 * always use the unfiltered observations, even when filtered IDs match.
 *
 * @param check - Observations for a single viewer and parent.
 * @returns Unique direct replies, comparable count difference, coverage and source breakdown.
 */
export function getReplyComparison(check: Extract<Check, { kind: 'thread' }>) {
  const coverage = getReplyCoverage(check)

  if (!coverage || !check.relevance || !check.recency) {
    return
  }

  const relevant = summarizeReplySources(
    check.relevance,
    coverage.exclusive.relevance,
  )
  const recent = summarizeReplySources(
    check.recency,
    coverage.exclusive.recency,
  )
  let shared = 0

  for (const id of relevant.retained) {
    if (recent.retained.has(id)) {
      shared++
    }
  }

  // Count each direct reply once, including confirmed folds. A moving parent
  // count gives the two snapshots different baselines, so omit the difference.
  const loaded = new Set([...check.relevance.ids, ...check.recency.ids]).size
  const expected = check.relevance.diagnostics?.expected
  const difference =
    expected !== undefined && expected === check.recency.diagnostics?.expected
      ? expected - loaded
      : undefined

  return {
    loaded,
    difference,
    coverage,
    counts: { relevance: relevant.counts, recency: recent.counts },
    filtered: {
      shared,
      relevance: relevant.retained.size - shared,
      recency: recent.retained.size - shared,
    },
  }
}

/**
 * Compare positions in one viewer's loaded direct replies. A count match
 * never authorizes an absence claim when pagination remains open.
 *
 * @param check - Both sorts of the same parent conversation.
 * @param id - Sampled direct reply ID.
 * @returns One-based ranks and their coverage label when both ranks exist.
 */
export function getReplyPositions(
  check: Extract<Check, { kind: 'thread' }>,
  id: string,
) {
  const { relevance, recency } = check

  if (!relevance || !recency) {
    return
  }

  const relevant = relevance.ids.indexOf(id) + 1
  const recent = recency.ids.indexOf(id) + 1

  if (!relevant || !recent) {
    return
  }

  // Different lists can have equal totals when replies change between loads.
  const covered = getReplyCoverage(check)?.covered

  return {
    relevant,
    recent,
    label: covered ? 'checks.position' : 'checks.loadedPosition',
  } as const
}

/**
 * Report only observed differences. Missing pages cannot establish absence.
 *
 * @param check - Both sorts from the same conversation.
 * @param id - Profile reply being checked.
 * @returns Translation key for the matching evidence.
 */
export function getReplyStatus(
  check: Extract<Check, { kind: 'thread' }>,
  id: string,
) {
  const { relevance, recency } = check

  if (
    relevance?.complete
    && recency?.complete
    && recency.ids.includes(id)
    && relevance.ids.indexOf(id) > recency.ids.indexOf(id)
  ) {
    return 'checks.lower'
  }

  if (relevance?.ids.includes(id)) {
    return 'checks.visible'
  }

  if (recency?.ids.includes(id)) {
    return relevance?.complete && recency.complete
      ? 'checks.latestOnly'
      : 'checks.foundLatest'
  }

  if (check.initial?.ids.includes(id)) {
    return 'checks.initial'
  }

  if (relevance?.complete && recency?.complete) {
    return 'checks.absent'
  }

  return 'checks.partial'
}

/**
 * Compare loaded IDs in the same sort without interpreting rank changes as
 * new replies. The combined row counts each ID once across all four lists.
 *
 * @param current - Newer observation for the selected conversation.
 * @param older - Earlier observations in reverse chronological order.
 * @returns The nearest other identified viewer with both sorts, if available.
 */
export function getViewerComparison(
  current: Check,
  older: (Check | undefined)[],
) {
  if (
    current.kind !== 'thread'
    || !current.viewer
    || !current.relevance
    || !current.recency
  ) {
    return
  }

  const previous = older.find(
    check =>
      check?.kind === 'thread'
      && check.target === current.target
      && check.viewer
      && check.viewer.viewerId !== current.viewer?.viewerId
      && check.relevance
      && check.recency,
  )

  if (
    previous?.kind !== 'thread'
    || !previous.viewer
    || !previous.relevance
    || !previous.recency
  ) {
    return
  }

  const expected = current.relevance.diagnostics?.expected
  const stable =
    expected !== undefined
    && [current.recency, previous.relevance, previous.recency].every(
      result => result.diagnostics?.expected === expected,
    )
  const combined = compareReplyIds(
    [...current.relevance.ids, ...current.recency.ids],
    [...previous.relevance.ids, ...previous.recency.ids],
  )

  return {
    current: current.viewer.handle,
    previous: previous.viewer.handle,
    relevance: compareReplyRanks(current.relevance, previous.relevance),
    recency: compareReplyRanks(current.recency, previous.recency),
    union: combined,
    difference: stable ? expected - combined.loaded : undefined,
  }
}

/**
 * Index each reply at its first one-based position in the loaded list.
 * A missing preview carries no evidence about the section containing the reply.
 *
 * @param result - One viewer's unfiltered results for a single sort.
 * @returns Display positions and observed sections keyed by direct reply ID.
 */
function indexReplyRanks(result: Results) {
  const sources = new Map(result.previews?.map(item => [item.id, item.source]))
  const ranks = new Map<
    string,
    { rank: number; source: ReplyPreview['source'] }
  >()

  for (const [index, id] of result.ids.entries()) {
    if (!ranks.has(id)) {
      ranks.set(id, {
        rank: index + 1,
        source: sources.get(id) ?? 'unknownSource',
      })
    }
  }

  return ranks
}

/**
 * Compare only shared direct replies. Unknown sources and missing IDs never
 * establish a change between the main list and the probable spam section.
 *
 * @param current - Newer viewer's loaded list.
 * @param previous - Reference viewer's list in the same sort.
 * @returns Confirmed section differences first, then largest rank gaps.
 */
function compareReplyRanks(current: Results, previous: Results) {
  const latest = new Map(current.previews?.map(item => [item.id, item]))
  const earlier = new Map(previous.previews?.map(item => [item.id, item]))
  const reference = indexReplyRanks(previous)
  const replies = []
  let rankChanges = 0
  let foldChanges = 0
  let unknownSources = 0

  for (const [id, position] of indexReplyRanks(current)) {
    const prior = reference.get(id)

    if (!prior) {
      continue
    }

    const gap = Math.abs(position.rank - prior.rank)
    const unknown =
      position.source === 'unknownSource' || prior.source === 'unknownSource'
    const foldChanged = !unknown && position.source !== prior.source

    rankChanges += Number(gap > 0)
    foldChanges += Number(foldChanged)
    unknownSources += Number(unknown)
    replies.push({
      id,
      current: position,
      previous: prior,
      gap,
      foldChanged,
      author: latest.get(id)?.author ?? earlier.get(id)?.author,
      excerpt: latest.get(id)?.excerpt ?? earlier.get(id)?.excerpt,
    })
  }

  replies.sort(
    (a, b) => Number(b.foldChanged) - Number(a.foldChanged) || b.gap - a.gap,
  )

  return {
    ...compareReplyIds(current.ids, previous.ids),
    replies,
    rankChanges,
    foldChanges,
    unknownSources,
  }
}

/**
 * Preserve the original order of IDs exclusive to each viewer.
 *
 * @param current - Direct reply IDs from the newer observation.
 * @param previous - Direct reply IDs from the reference observation.
 * @returns Intersection and union sizes plus both directional differences.
 */
function compareReplyIds(current: string[], previous: string[]) {
  const left = new Set(current)
  const right = new Set(previous)
  const onlyCurrent = [...left].filter(id => !right.has(id))
  const onlyPrevious = [...right].filter(id => !left.has(id))

  return {
    shared: left.size - onlyCurrent.length,
    loaded: right.size + onlyCurrent.length,
    onlyCurrent,
    onlyPrevious,
  }
}

/**
 * Compare the same sample in two identified viewers' loaded lists.
 * Unknown fields and different targets never count as differences.
 *
 * @param current - More recent tab.
 * @param previous - Earlier tab for the same check.
 * @param ids - Profile samples shared by both observations.
 * @returns Count of changed sample results and suggestion status, when comparable.
 */
export function compareChecks(current: Check, previous: Check, ids: string[]) {
  if (
    !current.viewer
    || !previous.viewer
    || current.viewer.viewerId === previous.viewer.viewerId
    || current.target !== previous.target
  ) {
    return
  }

  if (current.kind === 'search' && previous.kind === 'search') {
    const suggestions =
      current.suggested !== undefined && previous.suggested !== undefined
    const latest = current.latest
    const older = previous.latest

    if (!suggestions && (!latest || !older || !ids.length)) {
      return
    }

    return (
      Number(suggestions && current.suggested !== previous.suggested)
      + (latest && older
        ? ids.filter(id => latest.ids.includes(id) !== older.ids.includes(id))
            .length
        : 0)
    )
  }

  if (current.kind === 'thread' && previous.kind === 'thread') {
    const sorts = (['relevance', 'recency'] as const).filter(
      sort => current[sort] && previous[sort],
    )

    if (!sorts.length || !ids.length) {
      return
    }

    return ids.filter(id =>
      sorts.some(
        sort =>
          current[sort]?.ids.indexOf(id) !== previous[sort]?.ids.indexOf(id),
      ),
    ).length
  }
}

/**
 * Keep the sample match count independent of the search pagination boundary.
 *
 * @param hits - Distinct sample posts observed in Latest.
 * @param total - Number of profile posts compared.
 * @param complete - Whether the end of the search was confirmed.
 * @returns The most relevant note for the displayed match count.
 */
export function getSearchNote(hits: number, total: number, complete: boolean) {
  if (complete) {
    return 'checks.end'
  }

  return total > 0 && hits === total ? 'checks.searchOpen' : 'checks.searchMore'
}
