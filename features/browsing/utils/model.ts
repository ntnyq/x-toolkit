import * as v from 'valibot'
import { isBookmarkPath } from '~/features/bookmarks/utils/routes'
import { getSource } from '~/features/browsing-history/utils/viewer'
import { ReaderSettingsSchema } from '~/features/reader/utils/settings'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { PostIdSchema, UserIdSchema } from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import {
  DEFAULT_KEYWORD_FILTER,
  DUPLICATE_SCOPES,
  READING_DISPLAY_OPTIONS,
  READING_DISPLAYS,
  TIMELINE_SCOPE,
} from '../constants'
import { KeywordFilterSchema } from './keywords'

/**
 * Opt-in display and exposure rules shared by settings and timeline tabs.
 */
export const ReadingSchema = v.object({
  relationshipBadges: v.fallback(v.boolean(), true),
  relationshipFilter: v.fallback(v.boolean(), true),
  followerCounts: v.fallback(v.boolean(), true),
  reader: v.fallback(v.boolean(), false),
  layout: v.fallback(ReaderSettingsSchema, v.parse(ReaderSettingsSchema, {})),
  replies: v.fallback(v.boolean(), false),
  filter: v.fallback(KeywordFilterSchema, DEFAULT_KEYWORD_FILTER),
  duplicates: v.fallback(v.boolean(), false),
  scope: v.fallback(v.picklist(DUPLICATE_SCOPES), TIMELINE_SCOPE),
  post: v.fallback(v.boolean(), true),
  repost: v.fallback(v.boolean(), true),
  video: v.fallback(v.boolean(), false),
  photo: v.fallback(v.boolean(), false),
  text: v.fallback(v.boolean(), false),
  enabled: v.fallback(v.boolean(), false),
  display: v.fallback(
    v.picklist(READING_DISPLAY_OPTIONS),
    READING_DISPLAYS.badge,
  ),
  dwell: v.fallback(v.picklist([1, 1.5, 3, 5]), 1.5),
  days: v.fallback(v.picklist([7, 30, 90]), 30),
  home: v.fallback(v.boolean(), true),
  lists: v.fallback(v.boolean(), true),
  search: v.fallback(v.boolean(), false),
  profile: v.fallback(v.boolean(), false),
  bookmarks: v.fallback(v.boolean(), false),
  detail: v.fallback(v.boolean(), false),
})

/**
 * Seconds within a finite, non-live video.
 */
const SecondsSchema = v.pipe(v.number(), v.finite(), v.minValue(0))
/**
 * Progress is identified by media ID or the post and one-based position.
 */
const MediaSchema = v.pipe(v.string(), v.regex(/^\d{1,25}(?:-\d{1,3})?$/))

/**
 * Branch selection and normalized progress contain no readable content.
 */
export const ReaderPositionSchema = v.object({
  branch: PostIdSchema,
  ratio: v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1)),
})
/**
 * Bounded operations accepted from a verified X tab.
 */
export const ActivitySchema = v.strictObject({
  type: v.literal(HISTORY_MESSAGES.activity),
  viewerId: UserIdSchema,
  operation: v.variant('action', [
    v.strictObject({
      action: v.picklist([
        ACTIVITY_ACTIONS.lookup,
        ACTIVITY_ACTIONS.mark,
        ACTIVITY_ACTIONS.unmark,
      ]),
      ids: v.pipe(v.array(PostIdSchema), v.nonEmpty(), v.maxLength(500)),
    }),
    v.strictObject({
      action: v.literal(ACTIVITY_ACTIONS.position),
      id: PostIdSchema,
    }),
    v.strictObject({
      action: v.literal(ACTIVITY_ACTIONS.bookmark),
      id: PostIdSchema,
      ...ReaderPositionSchema.entries,
    }),
    v.strictObject({
      action: v.literal(ACTIVITY_ACTIONS.resume),
      id: MediaSchema,
    }),
    v.strictObject({
      action: v.literal(ACTIVITY_ACTIONS.save),
      id: MediaSchema,
      postId: PostIdSchema,
      time: SecondsSchema,
      duration: SecondsSchema,
      at: SafeIntegerSchema,
    }),
    v.strictObject({ action: v.literal(ACTIVITY_ACTIONS.clearRead) }),
  ]),
})

/**
 * The operation payload excludes the account verified by the background.
 */
export type Activity = v.InferOutput<typeof ActivitySchema>['operation']

/**
 * Exclude the opening seconds and the completion window.
 * @param time - Elapsed seconds.
 * @param duration - Total seconds.
 * @returns Whether a position is worth restoring.
 */
export function canResume(time: number, duration: number) {
  return (
    Number.isFinite(duration)
    && duration >= 30
    && time >= 5
    && duration - time >= 5
    && time < duration * 0.95
  )
}

/**
 * Distinguish lists and bookmarks without persisting navigation URLs.
 * @param url - Current public X route.
 * @returns Configurable surface, if any.
 */
export function getReadingSource(url: string) {
  const source = getSource(url)

  if (source !== 'other') {
    return source
  }

  const path = new URL(url).pathname

  if (/^\/i\/lists\/\d+\/?$/.test(path)) {
    return 'lists'
  }

  if (isBookmarkPath(path) || /^\/(?:i\/)?bookmarks(?:\/|$)/.test(path)) {
    return 'bookmarks'
  }
}
