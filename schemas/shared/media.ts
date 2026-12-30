import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { REPLAY_RESOURCES } from '~/constants/replay'
import { MAX_MEDIA_PER_POST } from '~/constants/video'
import { normalizeReplayUrl } from '~/utils/replay/url'
import { normalizeImageUrl } from '~/utils/video/images'
import { normalizeVideoUrl } from '~/utils/video/url'
import { SafeIntegerSchema } from './number'

/**
 * One-based position within a post, shared by requests and progress updates.
 */
export const MediaIndexSchema = v.pipe(
  SafeIntegerSchema,
  v.minValue(1),
  v.maxValue(MAX_MEDIA_PER_POST),
)

/**
 * X media kinds with an MP4 source, including animations served as video.
 */
export const VideoMediaKindSchema = v.picklist([
  MEDIA_KINDS.video,
  MEDIA_KINDS.animatedGif,
])

/**
 * HTTPS MP4 on video.twimg.com with the fragment removed.
 * The final string check rejects the undefined result of a failed normalization.
 */
export const VideoUrlSchema = v.pipe(
  v.string(),
  v.transform(url => normalizeVideoUrl(url)),
  v.string(),
)

/**
 * Original photo or poster URL rebuilt without tracking and preview parameters.
 */
export const ImageUrlSchema = v.pipe(
  v.string(),
  v.transform(url => normalizeImageUrl(url)),
  v.string(),
)

/**
 * HTTPS HLS playlist on an allowed replay host. Segment URLs use separate rules.
 */
export const ReplayUrlSchema = v.pipe(
  v.string(),
  v.transform(url => normalizeReplayUrl(url, REPLAY_RESOURCES.playlist)),
  v.string(),
)

/**
 * Ordinary post videos use only X's video CDN, even for HLS.
 */
export const HlsVideoUrlSchema = v.pipe(
  ReplayUrlSchema,
  v.startsWith('https://video.twimg.com/'),
)
