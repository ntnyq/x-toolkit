import { isArray } from '@ntnyq/utils'
import { onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { localizeDownloadError } from '~/utils/i18n'
import { sendSubmission } from './submission'
import type { MediaPost } from '~/types/video'
import type { DownloadRequest } from './types'

function getSourceId(request: DownloadRequest, posts: Map<string, MediaPost>) {
  const media = posts.get(request.postId)?.media[request.mediaIndex - 1]

  if (
    !media
    || media.unavailableReason !== undefined
    || media.sourcePostId !== request.sourcePostId
  ) {
    return
  }

  if (request.type === 'download-hls') {
    return media.kind === 'video'
      && media.hasHls
      && media.id === request.mediaId
      ? media.id
      : undefined
  }

  if (request.type === 'download-image') {
    const kind = media.kind === 'photo' ? 'photo' : 'poster'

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
 */
export function useDownloadSubmission(
  getPosts: () => MediaPost[],
  onSubmitted?: () => void,
) {
  const isPending = shallowRef(false)
  const message = shallowRef('')
  const requestError = shallowRef('')
  const duplicateRequests = shallowRef<DownloadRequest[]>([])
  const readonlyDuplicates = readonly(duplicateRequests)
  let targets = new Map<DownloadRequest, string>()
  let single = false
  let disposed = false

  function dismissDuplicates() {
    duplicateRequests.value = []
  }

  function reconcile() {
    if (!targets.size) {
      return
    }

    const posts = new Map(getPosts().map(post => [post.id, post]))

    for (const [request, id] of targets) {
      if (getSourceId(request, posts) !== id) {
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
    disposed = true
  })

  async function send(
    input: DownloadRequest | DownloadRequest[],
    force: boolean,
  ) {
    const requests = isArray(input) ? input : [input]

    if (disposed || !requests.length || isPending.value) {
      return
    }

    const posts = new Map(getPosts().map(post => [post.id, post]))
    const current = new Map<DownloadRequest, string>()

    for (const request of requests) {
      const id = getSourceId(request, posts)

      if (id === undefined) {
        return
      }

      current.set(request, id)
    }

    targets = current
    single = !isArray(input)
    isPending.value = true
    requestError.value = ''
    dismissDuplicates()
    message.value = single
      ? i18n.t('download.startingSave')
      : requests.length > 1
        ? i18n.t('download.startingBatch', [requests.length])
        : i18n.t('download.starting')

    try {
      const response = await sendSubmission(input, force)

      if (disposed || current !== targets || !current.size) {
        return false
      }

      if (!response.ok) {
        message.value = ''
        requestError.value = localizeDownloadError(response.error)

        return false
      }

      const counts = { queued: 0, gif: 0, image: 0 }
      const errors: string[] = []
      const duplicates: DownloadRequest[] = []

      for (const item of response.results) {
        if (!current.has(item.request)) {
          continue
        }

        if (item.status === 'duplicate') {
          duplicates.push(item.request)
        } else if (item.status === 'failed') {
          errors.push(
            single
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
          counts[item.status]++
        }
      }

      duplicateRequests.value = duplicates
      requestError.value = errors.join(' · ')
      message.value = [
        single
          ? counts.queued
            ? i18n.t('download.queued')
            : ''
          : counts.queued || (!counts.gif && !counts.image)
            ? i18n.t('download.created', [counts.queued])
            : '',
        counts.gif ? i18n.t('gif.opened') : '',
        counts.image ? i18n.t('image.opened') : '',
      ]
        .filter(Boolean)
        .join(' ')

      return !errors.length && !duplicates.length
    } catch (error) {
      if (!disposed && current === targets && current.size) {
        message.value = ''
        requestError.value =
          error instanceof Error
            ? error.message
            : i18n.t('errors.downloadFailed')
      }

      return false
    } finally {
      if (!disposed && current === targets && current.size) {
        isPending.value = false
        onSubmitted?.()
      }
    }
  }

  function submit(input: DownloadRequest | DownloadRequest[]) {
    return send(input, false)
  }

  function confirmDuplicates() {
    reconcile()
    const [first] = duplicateRequests.value

    if (first) {
      return send(single ? first : duplicateRequests.value, true)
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
