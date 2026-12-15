import { isArray } from '@ntnyq/utils'
import * as v from 'valibot'
import {
  MAX_MEDIA_PER_POST,
  MAX_POST_DATE_LENGTH,
  MAX_POST_TEXT_LENGTH,
} from '~/constants/video'
import {
  AuthorSchema,
  BroadcastIdSchema,
  PostIdSchema,
} from '~/schemas/shared/identity'
import { omitUndefined, RecordSchema } from '~/schemas/shared/object'
import { mergeMedia, normalizeMediaItem } from '~/utils/video/media'
import type { MediaItemSchema } from './item'

export { MediaAttributionSchema } from './item'

/**
 * Post metadata used for display and filename expansion. Convert recognized
 * X timestamps to UTC before deriving the calendar date.
 */
export const PostMetadataSchema = v.object({
  author: v.fallback(v.optional(AuthorSchema), undefined),
  createdAt: v.fallback(
    v.optional(
      v.pipe(
        v.string(),
        v.maxLength(MAX_POST_DATE_LENGTH),
        v.toDate(),
        v.transform(date => date.toISOString()),
      ),
    ),
    undefined,
  ),
})

/**
 * Captures may omit the preview or include a full-length note.
 * @default ''
 */
const PostTextSchema = v.fallback(
  v.pipe(
    v.string(),
    v.transform(text => text.slice(0, MAX_POST_TEXT_LENGTH)),
  ),
  '',
)

/**
 * Standalone replay entries use a synthetic ID tied to exactly one broadcast.
 */
export const BroadcastPostSchema = v.pipe(
  RecordSchema,
  v.object({
    ...PostMetadataSchema.entries,
    broadcastId: BroadcastIdSchema,
    id: v.string(),
    text: PostTextSchema,
    // A replay uses its separate playlist, never media from the timeline.
    media: v.pipe(
      v.custom<unknown[]>(isArray),
      v.transform((): v.InferOutput<typeof MediaItemSchema>[] => []),
    ),
    relatedBroadcastId: v.fallback(v.optional(v.never()), undefined),
  }),
  v.transform(post => omitUndefined(post)),
  v.check(post => post.id === `broadcast-${post.broadcastId}`),
)

/**
 * Apply the capture limit before dropping malformed entries. Generated IDs
 * follow accepted positions, then matching media from the same post merge.
 *
 * @param items - Raw media entries in capture order.
 * @returns Normalized media in first-seen order, or an empty list if none are valid.
 */
function normalizePostMedia(items: unknown[]) {
  const media: v.InferOutput<typeof MediaItemSchema>[] = []

  for (const item of items.slice(0, MAX_MEDIA_PER_POST)) {
    const parsed = normalizeMediaItem(item, media.length + 1)

    if (parsed) {
      media.push(parsed)
    }
  }

  return mergeMedia(media)
}

/**
 * Timeline posts need media or a broadcast card. Validate the ID before
 * inspecting any media in a page-supplied message.
 */
export const TimelinePostSchema = v.pipe(
  RecordSchema,
  v.object({
    ...PostMetadataSchema.entries,
    id: PostIdSchema,
    broadcastId: v.fallback(v.optional(v.never()), undefined),
    text: PostTextSchema,
    media: v.custom<unknown[]>(isArray),
    relatedBroadcastId: v.fallback(v.optional(BroadcastIdSchema), undefined),
  }),
  v.transform(post => ({
    ...omitUndefined(post),
    media: normalizePostMedia(post.media),
  })),
  v.check(post => post.media.length > 0 || !!post.relatedBroadcastId),
)

/**
 * Only a standalone replay can carry the broadcast ID used to open a playlist.
 */
export const MediaPostSchema = v.union([
  TimelinePostSchema,
  BroadcastPostSchema,
])
