import type { InjectionKey } from 'vue'
import type { getViewerComparison, ReplyPreview } from './checks'

/**
 * Public text shared only within the open report, indexed by unique post ID.
 */
export const REPLY_PREVIEWS: InjectionKey<ReadonlyMap<string, ReplyPreview>> =
  Symbol('replyPreviews')

/**
 * Only confirmed sources qualify for either side of a fold difference.
 */
export const FOLD_FILTERS = [
  'allSections',
  'foldChanged',
  'bothFolded',
  'bothMain',
  'unknownSource',
] as const

/**
 * One sort's original positions and available public text.
 */
type RankedReply = NonNullable<
  ReturnType<typeof getViewerComparison>
>['relevance']['replies'][number]

/**
 * Keep original ranks and ordering while narrowing the displayed shared IDs.
 *
 * @param replies - Shared IDs from one sort.
 * @param query - Partial string ID or case-insensitive author handle.
 * @param minimum - Inclusive absolute rank gap.
 * @param maximum - Inclusive upper bound, empty for no upper bound.
 * @param section - Required relationship between the two observed sections.
 * @param previews - Text read before a conversation tab changed sorts.
 * @returns Matching rows with available author and excerpt.
 */
export function filterViewerReplies(
  replies: RankedReply[],
  query: string,
  minimum: string | number,
  maximum: string | number,
  section: (typeof FOLD_FILTERS)[number],
  previews?: ReadonlyMap<string, ReplyPreview>,
) {
  const term = query.trim().toLowerCase()
  const handle = term.replace(/^@/, '')

  return replies
    .map(reply => {
      const preview = previews?.get(reply.id)

      return {
        ...reply,
        author: reply.author ?? preview?.author,
        excerpt: reply.excerpt ?? preview?.excerpt,
      }
    })
    .filter(({ id, author, gap, current, previous, foldChanged }) => {
      if (
        term
        && !id.includes(term)
        && (!handle || !author?.toLowerCase().includes(handle))
      ) {
        return false
      }

      if (gap < Number(minimum) || (maximum !== '' && gap > Number(maximum))) {
        return false
      }

      switch (section) {
        case 'foldChanged':
          return foldChanged
        case 'bothFolded':
          return (
            current.source === 'spamSection'
            && previous.source === 'spamSection'
          )
        case 'bothMain':
          return current.source === 'mainList' && previous.source === 'mainList'
        case 'unknownSource':
          return (
            current.source === 'unknownSource'
            || previous.source === 'unknownSource'
          )
        default:
          return true
      }
    })
}
