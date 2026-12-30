import { isArray, isUndefined, keyBy, toArray } from '@ntnyq/utils'
import { onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { localizeDownloadError } from '~/utils/i18n'
import { SUBMISSION_RESULTS } from '../constants'
import { submitDownloadRequests } from '../utils/submission'
import type { Arrayable } from '@ntnyq/utils'
import type { MediaPost } from '~/types/video'
import type { DownloadRequest } from '../types'

/**
 * Provides live post data and a refresh hook for submission feedback.
 */
interface UseDownloadSubmissionOptions {
  /**
   * Visible posts used to check whether submitted media are still available.
   */
  getPosts: () => MediaPost[]
  /**
   * Runs when a submission settles while its targets are still relevant.
   */
  onSubmitted?: () => void
}

/**
 * Checks that the selected source still occupies the same post position.
 *
 * @param request - Original selection, including its source attribution.
 * @param post - Current post, if still visible.
 * @returns The matching media ID, or undefined for a stale selection.
 */
function getSourceId(request: DownloadRequest, post: MediaPost | undefined) {
  const media = post?.media[request.mediaIndex - 1]

  if (
    !media
    || !isUndefined(media.unavailableReason)
    || media.sourcePostId !== request.sourcePostId
  ) {
    return
  }

  if (request.type === DOWNLOAD_MESSAGES.downloadHls) {
    return media.kind === MEDIA_KINDS.video
      && media.hasHls
      && media.id === request.mediaId
      ? media.id
      : undefined
  }

  if (request.type === DOWNLOAD_MESSAGES.downloadImage) {
    const kind =
      media.kind === MEDIA_KINDS.photo ? MEDIA_KINDS.photo : MEDIA_KINDS.poster

    return kind === request.kind && media.imageUrl === request.url
      ? media.id
      : undefined
  }

  if (
    media.kind === request.kind
    && media.variants.some(variant => variant.url === request.url)
  ) {
    return media.id
  }
}

/**
 * Track the submitted sources independently of list order, selection and
 * display metadata.
 *
 * @param options - Live post lookup and submission callback.
 * @param options.getPosts - Returns the visible posts for checking source identity.
 * @param options.onSubmitted - Runs when a submission settles and its targets are still relevant.
 */
export function useDownloadSubmission({
  getPosts,
  onSubmitted,
}: UseDownloadSubmissionOptions) {
  const isPending = shallowRef(false)
  const message = shallowRef('')
  const requestError = shallowRef('')
  const duplicateRequests = shallowRef<DownloadRequest[]>([])
  const readonlyDuplicates = readonly(duplicateRequests)

  let targets = new Map<DownloadRequest, string>()
  let isSingleRequest = false
  let isDisposed = false

  function dismissDuplicates() {
    duplicateRequests.value = []
  }

  function reconcile() {
    if (!targets.size) {
      return
    }

    const posts = keyBy(getPosts(), 'id')

    for (const [request, id] of targets) {
      if (getSourceId(request, posts[request.postId]) !== id) {
        targets.delete(request)
      }
    }

    duplicateRequests.value = duplicateRequests.value.filter(request =>
      targets.has(request),
    )

    if (!targets.size) {
      isPending.value = false
      message.value = ''
      requestError.value = ''
    }
  }

  watch(
    getPosts,
    () => {
      reconcile()
    },
    { flush: 'sync' },
  )
  onScopeDispose(() => {
    isDisposed = true
  })

  async function send(input: Arrayable<DownloadRequest>, force: boolean) {
    const requests = toArray(input)

    if (isDisposed || !requests.length || isPending.value) {
      return
    }

    const posts = keyBy(getPosts(), 'id')
    const current = new Map<DownloadRequest, string>()

    for (const request of requests) {
      const id = getSourceId(request, posts[request.postId])

      if (isUndefined(id)) {
        return
      }

      current.set(request, id)
    }

    targets = current
    isSingleRequest = !isArray(input)
    isPending.value = true
    requestError.value = ''
    dismissDuplicates()
    message.value = isSingleRequest
      ? i18n.t('download.startingSave')
      : requests.length > 1
        ? i18n.t('download.startingBatch', [requests.length])
        : i18n.t('download.starting')

    try {
      const response = await submitDownloadRequests(input, force)

      // A newer submission can replace the target map before this reply arrives.
      if (isDisposed || current !== targets || !current.size) {
        return false
      }

      if (!response.ok) {
        message.value = ''
        requestError.value = localizeDownloadError(response.error)

        return false
      }

      let queued = 0
      const errors: string[] = []
      const duplicates: DownloadRequest[] = []

      for (const item of response.results) {
        if (!current.has(item.request)) {
          continue
        }

        if (item.status === SUBMISSION_RESULTS.duplicate) {
          duplicates.push(item.request)
        } else if (item.status === SUBMISSION_RESULTS.failed) {
          errors.push(
            isSingleRequest
              ? item.error
                ? localizeDownloadError(item.error)
                : i18n.t('download.reload')
              : i18n.t('download.postVideoError', [
                  item.request.postId,
                  String(item.request.mediaIndex),
                  localizeDownloadError(item.error),
                ]),
          )
        } else {
          queued++
        }
      }

      duplicateRequests.value = duplicates
      requestError.value = errors.join(' · ')
      message.value =
        queued === 0
          ? ''
          : isSingleRequest
            ? i18n.t('download.queued')
            : i18n.t('download.created', [queued])

      return !errors.length && !duplicates.length
    } catch (error) {
      if (!isDisposed && current === targets && current.size) {
        message.value = ''
        requestError.value =
          error instanceof Error
            ? error.message
            : i18n.t('errors.downloadFailed')
      }

      return false
    } finally {
      if (!isDisposed && current === targets && current.size) {
        isPending.value = false
        onSubmitted?.()
      }
    }
  }

  function submit(input: Arrayable<DownloadRequest>) {
    return send(input, false)
  }

  function confirmDuplicates() {
    reconcile()
    const [first] = duplicateRequests.value

    if (first) {
      return send(isSingleRequest ? first : duplicateRequests.value, true)
    }
  }

  return {
    isPending,
    message,
    requestError,
    duplicateRequests: readonlyDuplicates,
    submit,
    confirmDuplicates,
    dismissDuplicates,
  }
}
