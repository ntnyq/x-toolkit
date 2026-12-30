import { filterFalsy, pick, removeArrayItemInPlace, unique } from '@ntnyq/utils'
import { REPLAY_RESOURCES } from '~/constants/replay'
import { MAX_MEDIA_URL_LENGTH, MAX_VIDEO_VARIANTS } from '../../constants/video'
import { selectVariantFromSortedList, sortVariants } from '../video/variants'
import {
  ReplayFormatError,
  ReplayLimitError,
  ReplayUnfinishedError,
} from './errors'
import { normalizeReplayUrl } from './url'
import type { ReplayResource } from '~/constants/replay'
import type { QualityPreference } from '../../types/video'

/**
 * Maximum number of media segments in a replay download across video and audio tracks.
 */
export const MAX_REPLAY_SEGMENTS = 16_384

/**
 * Maximum combined length of resolved segment URLs per track in UTF-16 code units.
 */
const MAX_TOTAL_SEGMENT_URL_LENGTH = 8 * 1024 * 1024

/**
 * Quality choices for live replays, including lower resolution caps.
 */
export type ReplayQualityPreference = QualityPreference | '360p' | '480p'

/**
 * Validated resources for a single fragmented MP4 or MPEG-TS playlist.
 */
export interface ReplayTrack {
  /**
   * Initialization segment URL for fragmented MP4 playlists. MPEG-TS playlists omit it.
   */
  init?: string
  /**
   * Absolute media segment URLs in playback order.
   */
  segments: string[]
  /**
   * Wall-clock starts and durations for independently decodable TS segments.
   */
  transportTimeline?: {
    /**
     * Wall-clock segment start in milliseconds since the Unix epoch.
     */
    startMs: number
    /**
     * Segment duration in seconds from the playlist's EXTINF tag.
     */
    durationSeconds: number
  }[]
}

/**
 * Candidate video rendition from a replay master playlist.
 */
interface ReplayVariant {
  /**
   * Absolute URL of the video media playlist.
   */
  videoUrl: string
  /**
   * Audio group identifier referenced by the stream, when declared.
   */
  audioGroup?: string
  /**
   * Whether the variant's codec declaration includes supported AAC audio.
   */
  audioRequired: boolean
  /**
   * Declared frame width in pixels, or zero when unknown.
   */
  width: number
  /**
   * Declared frame height in pixels, or zero when unknown.
   */
  height: number
  /**
   * Declared bandwidth in bits per second.
   */
  bitrate: number
}

/**
 * Display information for a rendition advertised by the replay master playlist.
 */
export type ReplayRendition = Pick<
  ReplayVariant,
  'width' | 'height' | 'bitrate'
>

/**
 * Compares the quality fields used to deduplicate and reselect HLS renditions.
 *
 * @param a - First quality choice.
 * @param b - Candidate choice from the master playlist.
 * @returns Whether width, height and bitrate all match exactly.
 */
export function isSameRendition(a: ReplayRendition, b: ReplayRendition) {
  return a.width === b.width && a.height === b.height && a.bitrate === b.bitrate
}

/**
 * The next rendition that can be tried after a replay segment fails.
 */
export interface ReplayRenditionRetry {
  /**
   * Candidate video playlist URL, verified again against the master on retry.
   */
  videoUrl: string
  /**
   * Display information for the candidate.
   */
  rendition: ReplayRendition
  /**
   * Renditions that have already failed during this sequence of attempts.
   */
  failedUrls: readonly string[]
}

/**
 * Selects a rendition for an initial download or a retry.
 */
export interface ReplaySelectionOptions {
  /**
   * Preferred playback quality when no exact rendition is requested.
   */
  quality: ReplayQualityPreference
  /**
   * Exact alternative to try after a previous failure.
   */
  retry?: ReplayRenditionRetry
  /**
   * Exact rendition selected in the media list.
   */
  rendition?: ReplayRendition
}

/**
 * Audio choice advertised by a replay master playlist.
 */
interface AudioRendition {
  /**
   * Identifier of the audio group containing this rendition.
   */
  group: string
  /**
   * Whether the playlist marks this rendition as the group's default.
   */
  isDefault: boolean
  /**
   * Absolute URL of a separate audio playlist, when one is provided.
   */
  url?: string
}

/**
 * Decodes an HLS playlist, reporting invalid UTF-8 as an unsupported format.
 *
 * @param bytes - Playlist response bytes.
 * @returns The decoded playlist text.
 * @throws {ReplayFormatError} When the payload is invalid UTF-8.
 */
export function decodeReplayPlaylist(bytes: Uint8Array<ArrayBuffer>) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    throw new ReplayFormatError(undefined, { cause: error })
  }
}

/**
 * Stops parsing when a replay contains malformed or unsupported data.
 *
 * @throws {ReplayFormatError} Always.
 */
function throwReplayFormatError(): never {
  throw new ReplayFormatError()
}

/**
 * Validates the HLS header and removes blank lines from a playlist.
 *
 * @param body - Decoded playlist text.
 * @returns Nonempty playlist lines in their original order, excluding the header.
 * @throws {ReplayFormatError} When the HLS header is missing or invalid.
 */
function readPlaylistLines(body: string): string[] {
  const [header, ...lines] = filterFalsy(body.split(/\r?\n/))

  if (header !== '#EXTM3U') {
    throwReplayFormatError()
  }

  return lines
}

/**
 * One attribute and its separator in an HLS tag.
 */
const RE_TAG_ATTRIBUTE = /([A-Z0-9-]+)=("[^"\r\n]*"|[^",\s]+)(,|$)/gy

/**
 * Parses the comma-separated attribute list of an HLS tag.
 *
 * @param value - Attribute list with the tag prefix removed.
 * @returns Unique attribute names and their unquoted values.
 * @throws {ReplayFormatError} When the list is empty, malformed, or repeats a name.
 */
function parseTagAttributes(value: string) {
  const attributes = new Map<string, string>()
  let end = 0

  for (const match of value.matchAll(RE_TAG_ATTRIBUTE)) {
    const [, key, item, separator] = match

    if (!key || !item || attributes.has(key)) {
      throwReplayFormatError()
    }

    attributes.set(key, item.startsWith('"') ? item.slice(1, -1) : item)
    end = match.index + match[0].length

    if (separator && end === value.length) {
      throwReplayFormatError()
    }
  }

  if (!end || end !== value.length) {
    throwReplayFormatError()
  }

  return attributes
}

/**
 * Resolves a replay URI and validates the URL against the allowed host and file formats.
 *
 * @param value - Absolute or relative URI from the playlist.
 * @param base - URL of the playlist containing the URI.
 * @param kind - Resource type used to validate the file extension.
 * @returns An absolute HTTPS URL with any fragment removed.
 * @throws {ReplayFormatError} When the URI or resolved resource is unsupported.
 */
function resolveUrl(value: string, base: string, kind: ReplayResource) {
  if (value.length > MAX_MEDIA_URL_LENGTH || /[\s\\]/.test(value)) {
    throwReplayFormatError()
  }

  try {
    const url = new URL(value, base)
    const normalized = normalizeReplayUrl(url.href, kind)

    if (normalized && url.origin === new URL(base).origin) {
      return normalized
    }
  } catch {}

  throwReplayFormatError()
}

/**
 * Recognizes comments and metadata that both master and media parsers can skip.
 *
 * @param line - Nonempty playlist line.
 * @returns Whether the line can be ignored by either parser.
 */
function isIgnorablePlaylistLine(line: string) {
  return (
    line.startsWith('#')
    && (!line.startsWith('#EXT')
      || /^#EXT-X-VERSION:\d+$/.test(line)
      || line === '#EXT-X-INDEPENDENT-SEGMENTS')
  )
}

/**
 * Resolves the default or sole audio rendition in a variant's audio group.
 *
 * @param variant - Video rendition from the master playlist.
 * @param audio - Audio renditions from the same playlist.
 * @returns The resolved variant, or undefined when the group is ambiguous or missing.
 */
function resolveVariantAudio(variant: ReplayVariant, audio: AudioRendition[]) {
  const group = audio.filter(item => item.group === variant.audioGroup)
  const defaults = group.filter(item => item.isDefault)
  const selected =
    defaults.length === 1
      ? defaults[0]
      : group.length === 1
        ? group[0]
        : undefined

  if (!variant.audioGroup || selected) {
    return {
      ...variant,
      audioUrl: selected?.url,
      audioRequired: variant.audioRequired || Boolean(variant.audioGroup),
    }
  }
}

/**
 * Lists compatible video renditions together with their resolved audio tracks.
 *
 * @param body - Decoded HLS master or media playlist.
 * @param url - Playlist URL used to resolve same-origin video and audio references.
 * @returns Variants in playlist order, or undefined when no stream declarations are present.
 * @throws {ReplayFormatError} When the header or master is invalid or no compatible variant remains.
 * @throws {ReplayLimitError} When stream or media declarations exceed their respective limits.
 */
export function listReplayVariants(body: string, url: string) {
  const lines = readPlaylistLines(body)

  if (!lines.some(line => line.startsWith('#EXT-X-STREAM-INF:'))) {
    return
  }

  const variants: ReplayVariant[] = []
  const audio: AudioRendition[] = []
  let variantCount = 0
  let renditionCount = 0

  for (const [index, line] of lines.entries()) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      if (++variantCount > MAX_VIDEO_VARIANTS) {
        throw new ReplayLimitError()
      }

      const next = lines[index + 1]

      if (!next || next.startsWith('#')) {
        throwReplayFormatError()
      }

      const info = parseTagAttributes(line.slice('#EXT-X-STREAM-INF:'.length))
      const codecs = info
        .get('CODECS')
        ?.split(',')
        .map(codec => codec.trim())
      const bitrate = Number(info.get('BANDWIDTH'))
      const size = info.get('RESOLUTION')?.match(/^(\d{1,5})x(\d{1,5})$/)
      const audioRequired =
        codecs?.some(codec => /^mp4a\.40\.(?:2|5|29)$/i.test(codec)) ?? false

      if (
        Number.isSafeInteger(bitrate)
        && bitrate > 0
        && !info.has('VIDEO')
        && (!codecs
          || (codecs.some(codec => /^avc[13](?:\.[\da-f]{6})?$/i.test(codec))
            && codecs.every(codec =>
              /^(?:avc[13](?:\.[\da-f]{6})?|mp4a\.40\.(?:2|5|29))$/i.test(
                codec,
              ),
            )))
      ) {
        variants.push({
          videoUrl: resolveUrl(next, url, REPLAY_RESOURCES.playlist),
          audioGroup: info.get('AUDIO'),
          audioRequired,
          width: Number(size?.[1] ?? 0),
          height: Number(size?.[2] ?? 0),
          bitrate,
        })
      }
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      if (++renditionCount > MAX_VIDEO_VARIANTS) {
        throw new ReplayLimitError()
      }

      const info = parseTagAttributes(line.slice('#EXT-X-MEDIA:'.length))
      const group = info.get('GROUP-ID')
      const uri = info.get('URI')

      if (group && info.get('TYPE') === 'AUDIO') {
        audio.push({
          group,
          isDefault: info.get('DEFAULT') === 'YES',
          url: uri
            ? resolveUrl(uri, url, REPLAY_RESOURCES.playlist)
            : undefined,
        })
      }
    } else if (
      !isIgnorablePlaylistLine(line)
      && !line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')
      && !line.startsWith('#EXT-X-SESSION-DATA:')
      && !/^#EXT-X-DYNAMICALLY-GENERATED(?::|$)/.test(line)
      && (line.startsWith('#')
        || !lines[index - 1]?.startsWith('#EXT-X-STREAM-INF:'))
    ) {
      throwReplayFormatError()
    }
  }

  const compatible = variants.flatMap(
    variant => resolveVariantAudio(variant, audio) ?? [],
  )

  if (!compatible.length) {
    throwReplayFormatError()
  }

  return compatible
}

/**
 * Selects a compatible H.264 variant and resolves its default or sole audio rendition.
 *
 * @param body - Decoded master or media playlist text.
 * @param url - Playlist URL used to resolve child playlist references.
 * @param options - Quality preference, exact selection, or retry candidate.
 * @returns The selected variant with audio and an available alternative, or undefined for a direct media playlist.
 * @throws {ReplayFormatError} When the playlist is invalid or the variant or audio selection is unsupported.
 * @throws {ReplayLimitError} When the master playlist declares too many variants or renditions.
 */
export function selectReplayVariant(
  body: string,
  url: string,
  options: ReplaySelectionOptions,
) {
  const { quality, retry, rendition } = options
  const compatible = listReplayVariants(body, url)

  if (!compatible) {
    if (retry || rendition) {
      throwReplayFormatError()
    }

    return
  }

  const sorted = sortVariants(compatible)
  const selected = retry
    ? (compatible.find(item => item.videoUrl === retry.videoUrl)
      ?? throwReplayFormatError())
    : rendition
      ? (compatible.find(item => isSameRendition(item, rendition))
        ?? throwReplayFormatError())
      : (selectVariantFromSortedList(sorted, quality)
        ?? throwReplayFormatError())

  // An explicit quality must not silently switch MPEG-TS segments to a different rendition.
  if (rendition) {
    return {
      ...selected,
      segmentPlaylistUrls: [],
      retry: undefined,
    }
  }

  const failedUrls = [...(retry?.failedUrls ?? []), selected.videoUrl]
  const remaining = sorted.filter(item => !failedUrls.includes(item.videoUrl))
  const alternative = selectVariantFromSortedList(remaining, quality)
  // A replacement segment must work with the audio already selected for the track.
  const segmentAlternatives = sorted.filter(
    item =>
      item.videoUrl !== selected.videoUrl
      && item.audioUrl === selected.audioUrl
      && item.audioRequired === selected.audioRequired,
  )
  const segmentPlaylistUrls: string[] = []

  while (segmentAlternatives.length) {
    const next =
      selectVariantFromSortedList(segmentAlternatives, quality)
      ?? throwReplayFormatError()

    segmentPlaylistUrls.push(next.videoUrl)
    removeArrayItemInPlace(segmentAlternatives, next)
  }

  return {
    ...selected,
    segmentPlaylistUrls: unique(segmentPlaylistUrls),
    retry: alternative && {
      videoUrl: alternative.videoUrl,
      rendition: pick(alternative, ['width', 'height', 'bitrate']),
      failedUrls,
    },
  }
}

/**
 * Parses a completed fragmented MP4 or MPEG-TS playlist into its ordered resources.
 *
 * @param body - Decoded media playlist text.
 * @param url - Playlist URL used to resolve initialization and segment references.
 * @returns Validated initialization and media segment URLs in playback order.
 * @throws {ReplayUnfinishedError} When the playlist is an event or has no end marker.
 * @throws {ReplayFormatError} When the playlist contains malformed or unsupported data.
 * @throws {ReplayLimitError} When segment count or resolved URL length exceeds the track budget.
 */
export function parseReplayTrack(body: string, url: string): ReplayTrack {
  const lines = readPlaylistLines(body)

  if (
    !lines.includes('#EXT-X-ENDLIST')
    || lines.includes('#EXT-X-PLAYLIST-TYPE:EVENT')
  ) {
    throw new ReplayUnfinishedError()
  }

  let init: string | undefined
  let durationSeconds = 0
  let startMs = Number.NaN
  let totalSegmentUrlLength = 0
  let hasEndTag = false
  const segments: string[] = []
  const timeline: NonNullable<ReplayTrack['transportTimeline']> = []

  for (const line of lines) {
    if (isIgnorablePlaylistLine(line)) {
      continue
    }

    if (hasEndTag) {
      throwReplayFormatError()
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const map = parseTagAttributes(line.slice('#EXT-X-MAP:'.length))
      const uri = map.get('URI')
      const resource =
        uri && !map.has('BYTERANGE')
          ? resolveUrl(uri, url, REPLAY_RESOURCES.segment)
          : throwReplayFormatError()

      if (
        /\.ts$/i.test(new URL(resource).pathname)
        || (init ? init !== resource : segments.length > 0)
      ) {
        throwReplayFormatError()
      }

      init = resource
    } else if (line.startsWith('#EXTINF:')) {
      const seconds = line.match(/^#EXTINF:(\d+(?:\.\d+)?),/)?.[1]

      const parsed = Number(seconds)

      if (durationSeconds || !Number.isFinite(parsed) || parsed <= 0) {
        throwReplayFormatError()
      }

      durationSeconds = parsed
    } else if (line === '#EXT-X-ENDLIST') {
      hasEndTag = true
    } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      startMs = Date.parse(line.slice('#EXT-X-PROGRAM-DATE-TIME:'.length))
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const key = parseTagAttributes(line.slice('#EXT-X-KEY:'.length))

      if (key.size !== 1 || key.get('METHOD') !== 'NONE') {
        throwReplayFormatError()
      }
    } else if (!line.startsWith('#')) {
      if (!durationSeconds) {
        throwReplayFormatError()
      }

      const segment = resolveUrl(line, url, REPLAY_RESOURCES.segment)
      const isTransportStream = /\.ts$/i.test(new URL(segment).pathname)

      if (init ? isTransportStream : !isTransportStream) {
        throwReplayFormatError()
      }

      totalSegmentUrlLength += segment.length

      if (
        segments.length >= MAX_REPLAY_SEGMENTS
        || totalSegmentUrlLength > MAX_TOTAL_SEGMENT_URL_LENGTH
      ) {
        throw new ReplayLimitError()
      }

      segments.push(segment)
      timeline.push({ startMs, durationSeconds })
      durationSeconds = 0
      startMs = Number.NaN
    } else if (
      !/^#EXT-X-(?:TARGETDURATION|MEDIA-SEQUENCE|DISCONTINUITY-SEQUENCE):\d+$/.test(
        line,
      )
      && line !== '#EXT-X-PLAYLIST-TYPE:VOD'
    ) {
      throwReplayFormatError()
    }
  }

  if (!segments.length || durationSeconds) {
    throwReplayFormatError()
  }

  // Cross-rendition replacement needs a distinct timestamp for every independent TS segment.
  const hasIndependentTimeline =
    !init
    && lines.includes('#EXT-X-INDEPENDENT-SEGMENTS')
    && timeline.every(
      ({ startMs }, index) =>
        Number.isFinite(startMs)
        && startMs > (timeline[index - 1]?.startMs ?? -Infinity),
    )

  return {
    ...(init ? { init } : {}),
    segments,
    ...(hasIndependentTimeline ? { transportTimeline: timeline } : {}),
  }
}

/**
 * Maps independently decodable backup segments onto the primary track.
 * Only segments with the same start time and duration can replace each other.
 *
 * @param primary - Track whose playback sequence must be preserved.
 * @param backup - Candidate track from another rendition of the same replay.
 * @returns Backup URLs with undefined for unmatched segments, or undefined if either timeline is missing.
 */
export function alignReplayTransportSegments(
  primary: ReplayTrack,
  backup: ReplayTrack,
) {
  if (!primary.transportTimeline || !backup.transportTimeline) {
    return
  }

  const backupByStartMs = new Map(
    backup.transportTimeline.map(({ startMs, durationSeconds }, index) => [
      startMs,
      { durationSeconds, url: backup.segments[index] },
    ]),
  )

  return primary.transportTimeline.map(({ startMs, durationSeconds }) => {
    const candidate = backupByStartMs.get(startMs)

    return candidate?.durationSeconds === durationSeconds
      ? candidate.url
      : undefined
  })
}
