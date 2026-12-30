import { isArray, uniqueBy } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { MAX_POST_TEXT_LENGTH } from '~/constants/video'
import { MAX_DOWNLOAD_BATCH_SIZE } from '~/features/downloads/constants'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  MediaAttributionSchema,
  PostMetadataSchema,
} from '~/schemas/media/post'
import { QualityPreferenceSchema } from '~/schemas/preference/download'
import { HlsRenditionSchema } from '~/schemas/replay/queue'
import { HlsVideoIdentitySchema } from '~/schemas/replay/video'
import { PostIdSchema } from '~/schemas/shared/identity'
import {
  ImageUrlSchema,
  MediaIndexSchema,
  VideoMediaKindSchema,
  VideoUrlSchema,
} from '~/schemas/shared/media'
import { ForceSchema } from '~/schemas/shared/message'
import { omitUndefined, RecordSchema } from '~/schemas/shared/object'
import { normalizeMediaId } from '~/utils/video/identity'
import { DOWNLOAD_MESSAGES } from './messageTypes'

/**
 * Optional filename metadata may be lost without invalidating the media source.
 * The post and its one-based media position are always required.
 */
const RequestEntries = {
  postId: PostIdSchema,
  mediaIndex: MediaIndexSchema,
  ...PostMetadataSchema.entries,
  ...MediaAttributionSchema.entries,
}

/**
 * Native MP4 request. Older captures may omit the kind or supply a prefixed
 * media key, but only the numeric ID can identify the same video across posts.
 */
const VideoRequestObjectSchema = v.object({
  ...RequestEntries,
  type: v.literal(DOWNLOAD_MESSAGES.downloadVideo),
  url: VideoUrlSchema,
  // A malformed preview must never block an otherwise valid MP4.
  videoTitleContext: v.fallback(
    v.optional(
      v.object({
        text: v.pipe(
          v.string(),
          v.nonEmpty(),
          v.maxLength(MAX_POST_TEXT_LENGTH),
        ),
        mediaCount: MediaIndexSchema,
      }),
    ),
    undefined,
  ),
  kind: v.optional(VideoMediaKindSchema),
  mediaId: v.optional(v.pipe(v.unknown(), v.transform(normalizeMediaId))),
})

/**
 * File task history retains the media identity for retries. The source URL
 * stays in session storage and is excluded from this record.
 */
export const FileTaskIdentitySchema = v.object({
  ...RequestEntries,
  type: v.literal(FILE_JOB_MESSAGES.fileTask),
  kind: v.picklist([
    MEDIA_KINDS.photo,
    MEDIA_KINDS.poster,
    MEDIA_KINDS.animatedGif,
  ]),
  mediaId: v.optional(v.pipe(v.unknown(), v.transform(normalizeMediaId))),
  url: v.optional(v.never()),
})

/**
 * Queue an HLS video by its captured identity and quality selection.
 * The task resolves the playlist from the source tab when it starts.
 */
export const HlsDownloadRequestSchema = v.strictObject({
  ...RequestEntries,
  ...HlsVideoIdentitySchema.entries,
  type: v.literal(DOWNLOAD_MESSAGES.downloadHls),
  kind: v.literal(MEDIA_KINDS.video),
  quality: QualityPreferenceSchema,
  rendition: v.optional(HlsRenditionSchema),
  url: v.optional(v.never()),
})

/**
 * Photos and video posters use a separate image source and save path.
 */
const ImageRequestObjectSchema = v.object({
  ...RequestEntries,
  type: v.literal(DOWNLOAD_MESSAGES.downloadImage),
  url: ImageUrlSchema,
  mediaId: v.optional(v.pipe(v.unknown(), v.transform(normalizeMediaId))),
  kind: v.picklist([MEDIA_KINDS.photo, MEDIA_KINDS.poster]),
})

/**
 * Strip transient post text even when restoring a record from storage.
 */
export const StoredVideoRequestSchema = v.pipe(
  RecordSchema,
  v.omit(VideoRequestObjectSchema, ['videoTitleContext']),
  v.transform(request => omitUndefined(request)),
)

/**
 * Native MP4 submission with optional local recognition input.
 */
export const VideoDownloadRequestSchema = v.pipe(
  RecordSchema,
  VideoRequestObjectSchema,
  v.transform(request => omitUndefined(request)),
)

/**
 * A standalone photo or poster request for background processing.
 */
export const ImageDownloadRequestSchema = v.pipe(
  RecordSchema,
  ImageRequestObjectSchema,
  v.transform(request => omitUndefined(request)),
)

/**
 * Select the source and kind rules from the request discriminator.
 */
export const DownloadRequestSchema = v.pipe(
  RecordSchema,
  v.variant('type', [
    VideoRequestObjectSchema,
    ImageRequestObjectSchema,
    HlsDownloadRequestSchema,
  ]),
  v.transform(request => omitUndefined(request)),
)

/**
 * Bound the input before parsing URLs. A repeated post and position would make
 * it impossible to match a batch response to a single request.
 */
export const DownloadRequestsSchema = v.pipe(
  v.custom<unknown[]>(isArray),
  v.nonEmpty(),
  v.maxLength(MAX_DOWNLOAD_BATCH_SIZE),
  v.array(DownloadRequestSchema),
  v.check(
    requests =>
      uniqueBy(requests, request => `${request.postId}:${request.mediaIndex}`)
        .length === requests.length,
  ),
)

/**
 * A one-item batch still uses the batch message and response format.
 */
const BatchObjectSchema = v.object({
  type: v.literal(DOWNLOAD_MESSAGES.downloadVideos),
  requests: DownloadRequestsSchema,
  force: ForceSchema,
})

/**
 * A complete batch message with all requests validated in input order.
 */
export const DownloadBatchSchema = v.pipe(RecordSchema, BatchObjectSchema)

/**
 * Keep the confirmation flag on the incoming message, outside stored requests.
 */
export const DownloadSubmissionSchema = v.pipe(
  RecordSchema,
  v.variant('type', [
    v.object({ ...VideoRequestObjectSchema.entries, force: ForceSchema }),
    v.object({ ...ImageRequestObjectSchema.entries, force: ForceSchema }),
    v.strictObject({ ...HlsDownloadRequestSchema.entries, force: ForceSchema }),
    BatchObjectSchema,
  ]),
  v.transform(request => omitUndefined(request)),
)
