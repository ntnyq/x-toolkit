import {
  differenceBy,
  groupBy,
  isUndefined,
  toArray,
  unique,
} from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/utils/requests'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import {
  selectVariantFromSortedList,
  sortVariants,
} from '~/utils/video/variants'
import type { DownloadRequest, DownloadStatus } from '~/features/downloads'
import type { MixedMediaPriority } from '~/features/preferences'
import type { MediaPost, QualityPreference } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'
import type {
  MediaSelectionRow,
  MediaSelectionScope,
  MediaSelectionState,
  QualityChoice,
} from '../types'

/**
 * Identifies a manual choice within a row by URL or HLS dimensions and bitrate.
 *
 * @param choice - Rendition selected for the media row.
 */
export function getChoiceKey(choice: QualityChoice) {
  return choice.url ?? `hls:${choice.width}x${choice.height}:${choice.bitrate}`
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
      const hasHls = media.kind === MEDIA_KINDS.video && media.hasHls
      const hlsVariants: QualityChoice[] = []

      if (available && hasHls) {
        const renditions = choices.get(`${key}:${media.id}`)

        // A zero bitrate leaves rendition selection to the background until HLS details are known.
        for (const rendition of renditions?.length
          ? renditions
          : [{ width: 0, height: 0, bitrate: 0 }]) {
          hlsVariants.push({ ...rendition, hls: true })
        }
      }

      const variants = sortVariants([...media.variants, ...hlsVariants])
      const variant = available
        ? (variants.find(
            item => getChoiceKey(item) === selection.variantUrlByKey[key],
          )
          ?? selectVariantFromSortedList(
            variants.filter(item => item.url || item.bitrate),
            quality,
          )
          ?? variants[0])
        : undefined

      const canDownload =
        available
        && (media.kind === MEDIA_KINDS.photo
          ? Boolean(media.imageUrl)
          : Boolean(variant))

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

    // An explicit row action also works when the row is excluded from the batch.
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

    if (row.media.kind === MEDIA_KINDS.photo || scope.posterOnly) {
      const request = createImageDownloadRequest(row.post, row.mediaIndex)

      return toArray(request)
    }

    const { variant } = row

    if (variant && 'hls' in variant) {
      const { width, height, bitrate } = variant

      return [
        {
          type: DOWNLOAD_MESSAGES.downloadHls,
          postId: row.post.id,
          mediaIndex: row.mediaIndex,
          mediaId: row.media.id,
          kind: MEDIA_KINDS.video,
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
 *
 * @param post - Current post, if still available.
 * @param quality - Preferred rendition when no manual choice is available.
 * @param choices - HLS lookup results keyed by captured source identity.
 * @returns All downloadable requests in post order, or an empty list for a missing post.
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
 * Selects all available items of the preferred type without renumbering them.
 * GIFs keep their own kind even when X serves them as MP4 files.
 *
 * @param requests - Downloadable items in the post's original order.
 * @param priority - Media type preferred for the double-click action.
 * @returns All requests when the preference is unrestricted or has no match.
 */
export function selectPreferredDownloads(
  requests: DownloadRequest[],
  priority: MixedMediaPriority,
) {
  if (priority === 'all') {
    return requests
  }

  const preferred = requests.filter(request =>
    priority === MEDIA_KINDS.photo
      ? request.type === DOWNLOAD_MESSAGES.downloadImage
      : request.type !== DOWNLOAD_MESSAGES.downloadImage
        && request.kind !== MEDIA_KINDS.animatedGif,
  )

  return preferred.length ? preferred : requests
}

/**
 * Match native tasks within their post. Older records may only have the
 * original position.
 *
 * @param rows - Current media positions and source IDs.
 * @param downloads - Queue snapshot to match against the rows.
 * @returns A map from every row key to its matching queue entries.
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
                === (row.media.kind === MEDIA_KINDS.photo
                  ? MEDIA_KINDS.photo
                  : MEDIA_KINDS.poster))
          )
        }

        if (row.media.kind === MEDIA_KINDS.photo) {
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
