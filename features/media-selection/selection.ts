import {
  differenceBy,
  groupBy,
  isUndefined,
  toArray,
  unique,
} from '@ntnyq/utils'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/requests'
import { normalizeMediaId } from '~/utils/video/identity'
import { preferSortedVariant, sortVariants } from '~/utils/video/variants'
import type {
  DownloadRequest,
  DownloadStatus,
} from '~/features/downloads/types'
import type {
  MediaItem,
  MediaPost,
  QualityPreference,
  VideoVariant,
} from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

export type QualityChoice =
  | VideoVariant
  | (ReplayRendition & { hls: true; url?: never })

export function choiceKey(choice: QualityChoice) {
  return choice.url ?? `hls:${choice.width}x${choice.height}:${choice.bitrate}`
}

/**
 * Manual quality choices and batch selection exclusions for the current page.
 */
export interface MediaSelectionState {
  /**
   * Manual quality choices indexed by post identifier and one-based media position.
   */
  variantUrlByKey: Record<string, string>
  /**
   * Downloadable media explicitly excluded from the batch selection.
   */
  excludedKeys: string[]
}

/**
 * Media entry with the quality and batch selection resolved for display.
 */
export interface MediaSelectionRow {
  /**
   * Stable post and media identity shared by selection and download requests.
   */
  key: string
  /**
   * Post metadata retained for batch requests and filenames.
   */
  post: MediaPost
  /**
   * Available versions and stream format for this media entry.
   */
  media: MediaItem
  /**
   * One-based media position within its own post.
   */
  mediaIndex: number
  /**
   * Whether this downloadable row belongs to the selected batch.
   */
  checked: boolean
  /**
   * Includes original photos and available MP4 or HLS videos.
   */
  canDownload: boolean
  /**
   * Effective manual quality choice or preferred video version.
   */
  variant?: QualityChoice
  variants: QualityChoice[]
  loadingChoices: boolean
  quality: QualityPreference
}

/**
 * Filters for a download action.
 */
export interface MediaSelectionScope {
  /**
   * Optional post filter for a per-post download action.
   */
  postId?: string
  /**
   * Optional one-based position for a single-item action within the selected post.
   */
  mediaIndex?: number
  /**
   * Requests only the cover of the targeted player.
   */
  posterOnly?: boolean
}

/**
 * Resolves current-page media against a shared selection and quality state.
 *
 * @param posts - Captured posts currently visible in the download surface.
 * @param quality - Saved quality preference for rows without a manual choice.
 * @param selection - Manual quality choices and explicit exclusions.
 * @param choices - HLS metadata indexed by post, position and captured media ID.
 * @returns Ordered media rows with identities scoped to each owning post.
 */
export function createMediaSelectionRows(
  posts: MediaPost[],
  quality: QualityPreference,
  selection: MediaSelectionState,
  choices: ReadonlyMap<string, ReplayRendition[]> = new Map(),
): MediaSelectionRow[] {
  const excludedKeys = new Set(selection.excludedKeys)

  return posts.flatMap(post =>
    post.media.map((media, offset) => {
      const mediaIndex = offset + 1
      const key = `${post.id}:${mediaIndex}`
      const available = isUndefined(media.unavailableReason)
      const hasHls = media.kind === 'video' && media.hasHls
      const hlsVariants: QualityChoice[] = []

      if (available && hasHls) {
        const renditions = choices.get(`${key}:${media.id}`)

        for (const rendition of renditions?.length
          ? renditions
          : [{ width: 0, height: 0, bitrate: 0 }]) {
          hlsVariants.push({ ...rendition, hls: true })
        }
      }

      const variants = sortVariants([...media.variants, ...hlsVariants])
      const variant = available
        ? (variants.find(
            item => choiceKey(item) === selection.variantUrlByKey[key],
          )
          ?? preferSortedVariant(
            variants.filter(item => item.url || item.bitrate),
            quality,
          )
          ?? variants[0])
        : undefined

      const canDownload =
        available
        && (media.kind === 'photo' ? Boolean(media.imageUrl) : Boolean(variant))

      return {
        canDownload,
        key,
        post,
        media,
        mediaIndex,
        variant,
        variants,
        loadingChoices: hasHls && !choices.has(`${key}:${media.id}`),
        quality,
        checked: canDownload && !excludedKeys.has(key),
      }
    }),
  )
}

/**
 * Updates a group or single-media selection while preserving unrelated posts.
 *
 * @param selection - Existing page selection state.
 * @param keys - Post and media pairs included in the selection action.
 * @param checked - Whether the targeted rows should be selected.
 * @returns A new selection state without mutating existing quality choices.
 */
export function setMediaChecked(
  selection: MediaSelectionState,
  keys: string[],
  checked: boolean,
): MediaSelectionState {
  return {
    ...selection,
    excludedKeys: checked
      ? differenceBy(selection.excludedKeys, keys, key => key)
      : unique([...selection.excludedKeys, ...keys]),
  }
}

/**
 * Builds a page batch or a single-post/media request without dropping selections.
 * Callers must enforce the batch limit before sending this complete request list.
 *
 * @param rows - Visible media with shared selection and quality state.
 * @param scope - Optional post, media, and cover filters.
 * @returns Every matching downloadable request in page order.
 */
export function createSelectedDownloadRequests(
  rows: MediaSelectionRow[],
  scope: MediaSelectionScope = {},
): DownloadRequest[] {
  return rows.flatMap<DownloadRequest>(row => {
    if (!isUndefined(scope.postId) && row.post.id !== scope.postId) {
      return []
    }

    if (
      isUndefined(scope.mediaIndex)
        ? !row.checked
        : row.mediaIndex !== scope.mediaIndex
    ) {
      return []
    }

    if (!isUndefined(row.media.unavailableReason)) {
      return []
    }

    if (row.media.kind === 'photo' || scope.posterOnly) {
      const request = createImageDownloadRequest(row.post, row.mediaIndex)

      return toArray(request)
    }

    const { variant } = row

    if (variant && 'hls' in variant) {
      const { width, height, bitrate } = variant

      return [
        {
          type: 'download-hls',
          postId: row.post.id,
          mediaIndex: row.mediaIndex,
          mediaId: row.media.id,
          kind: 'video',
          quality: row.quality,
          ...(bitrate ? { rendition: { width, height, bitrate } } : {}),
          author: row.post.author,
          createdAt: row.post.createdAt,
          sourceAuthor: row.media.sourceAuthor,
          sourcePostId: row.media.sourcePostId,
        },
      ]
    }

    return variant
      ? [createVideoDownloadRequest(row.post, row.mediaIndex, variant)]
      : []
  })
}

/**
 * Quick actions share the same availability and format rules as panel actions.
 */
export function createQuickDownloadRequests(
  post: MediaPost | undefined,
  quality: QualityPreference,
  choices?: ReadonlyMap<string, ReplayRendition[]>,
) {
  if (!post) {
    return []
  }

  return createSelectedDownloadRequests(
    createMediaSelectionRows(
      [post],
      quality,
      {
        variantUrlByKey: {},
        excludedKeys: [],
      },
      choices,
    ),
  )
}

/**
 * Match native tasks within their post. Older records may only have the
 * original position.
 */
export function matchRowDownloads(
  rows: MediaSelectionRow[],
  downloads: DownloadStatus[],
) {
  const byPost = groupBy(downloads, item => item.postId)
  const matches = new Map<string, DownloadStatus[]>()

  for (const row of rows) {
    const mediaId = normalizeMediaId(row.media.id)
    const tasks = byPost[row.post.id] ?? []

    matches.set(
      row.key,
      tasks.filter(item => {
        if (item.format === 'image') {
          return (
            item.mediaIndex === row.mediaIndex
            && (!item.imageKind
              || item.imageKind
                === (row.media.kind === 'photo' ? 'photo' : 'poster'))
          )
        }

        if (row.media.kind === 'photo') {
          return false
        }

        return mediaId && item.mediaId
          ? mediaId === item.mediaId
          : item.mediaIndex === row.mediaIndex
      }),
    )
  }

  return matches
}
