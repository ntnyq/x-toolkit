import * as v from 'valibot'
import { MAX_MEDIA_ID_LENGTH } from '~/constants/video'
import {
  MediaAttributionSchema,
  PostMetadataSchema,
} from '~/schemas/media/post'
import { PostIdSchema } from '~/schemas/shared/identity'
import { HlsVideoUrlSchema, MediaIndexSchema } from '~/schemas/shared/media'
import { omitUndefined, RecordSchema } from '~/schemas/shared/object'
import type { BroadcastReplay } from '~/utils/replay/broadcast'

/**
 * Bind a task to both the original row and its captured ID, including local
 * auto IDs. Only these fields appear in task URLs and open requests.
 */
export const HlsVideoIdentitySchema = v.object({
  postId: PostIdSchema,
  mediaIndex: MediaIndexSchema,
  mediaId: v.pipe(
    v.string(),
    v.maxLength(MAX_MEDIA_ID_LENGTH),
    v.regex(/^[\w-]+$/),
  ),
})

/**
 * Private handoff from the visible source post to the HLS task page.
 */
export const HlsVideoSchema = v.pipe(
  RecordSchema,
  v.object({
    ...HlsVideoIdentitySchema.entries,
    ...PostMetadataSchema.entries,
    ...MediaAttributionSchema.entries,
    playlist: HlsVideoUrlSchema,
  }),
  v.transform(video => omitUndefined(video)),
)

/**
 * Post ID, one-based media position and captured ID used to find a video.
 */
export type HlsVideoIdentity = v.InferOutput<typeof HlsVideoIdentitySchema>

/**
 * A post video or standalone broadcast with its captured HLS playlist.
 */
export type HlsSource = BroadcastReplay | v.InferOutput<typeof HlsVideoSchema>
