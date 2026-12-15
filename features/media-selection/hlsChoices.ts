import { isUndefined, mapAsync, toArray } from '@ntnyq/utils'
import * as v from 'valibot'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { browser } from '#imports'
import { useDownloadSubmission } from '~/features/downloads/useDownloadSubmission'
import { HlsChoicesSchema } from '~/schemas/replay/queue'
import { createQuickDownloadRequests } from './selection'
import type { HlsVideoIdentity } from '~/schemas/replay/video'
import type { MediaPost, QualityPreference } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

interface UseQuickDownloadOptions {
  /**
   * Current post, checked again after HLS lookups finish.
   */
  getPost: () => MediaPost | undefined
  /**
   * Quality used to choose media variants for the quick action.
   */
  getQuality: () => QualityPreference
}

export function hlsKey({ postId, mediaIndex, mediaId }: HlsVideoIdentity) {
  return `${postId}:${mediaIndex}:${mediaId}`
}

export function listHlsSources(posts: MediaPost[]) {
  return posts.flatMap(post =>
    post.media.flatMap((media, index) =>
      media.kind === 'video'
      && media.hasHls
      && isUndefined(media.unavailableReason)
        ? [{ postId: post.id, mediaIndex: index + 1, mediaId: media.id }]
        : [],
    ),
  )
}

/**
 * A failed lookup leaves MP4 and automatic HLS selection available.
 */
export async function readHlsChoices(
  identity: HlsVideoIdentity,
): Promise<ReplayRendition[]> {
  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'get-hls-choices',
      ...identity,
    })
    const parsed = v.safeParse(HlsChoicesSchema, response)

    if (parsed.success) {
      return parsed.output
    }
  } catch {
    // The source tab may have navigated during the lookup.
  }

  return []
}

/**
 * Keep quick actions pending from the first playlist lookup through submission.
 */
export function useQuickDownload({
  getPost,
  getQuality,
}: UseQuickDownloadOptions) {
  const submission = useDownloadSubmission({
    getPosts: () => toArray(getPost()),
  })
  const resolving = shallowRef(false)
  const isPending = computed(
    () => resolving.value || submission.isPending.value,
  )
  const quickRequests = computed(() =>
    createQuickDownloadRequests(getPost(), getQuality()),
  )

  async function submitQuick(mode: 'single' | 'batch') {
    const post = getPost()

    if (!post || isPending.value) {
      return
    }

    resolving.value = true

    try {
      const sources = listHlsSources([post])
      const quality = getQuality()
      const choices = new Map<string, ReplayRendition[]>()

      if (sources.length) {
        await mapAsync(sources, async source => {
          choices.set(hlsKey(source), await readHlsChoices(source))
        })
      }

      if (getPost()?.id !== post.id) {
        return
      }

      const requests = createQuickDownloadRequests(post, quality, choices)

      if (requests[0] && (mode === 'batch' || requests.length === 1)) {
        await submission.submit(mode === 'single' ? requests[0] : requests)
      }
    } finally {
      resolving.value = false
    }
  }

  return {
    ...submission,
    isPending,
    quickRequests,
    submitQuick,
  }
}

export function useHlsChoices(getPosts: () => MediaPost[]) {
  const choices = shallowRef(new Map<string, ReplayRendition[]>())

  const pending = new Map<string, HlsVideoIdentity>()
  const active = new Set<string>()
  let disposed = false

  function loadNext() {
    if (disposed) {
      return
    }

    while (pending.size && active.size < 4) {
      const next = pending.entries().next().value

      if (!next) {
        break
      }

      const [key, source] = next

      pending.delete(key)
      active.add(key)
      readHlsChoices(source).then(items => {
        active.delete(key)

        if (
          !disposed
          && listHlsSources(getPosts()).some(item => hlsKey(item) === key)
        ) {
          choices.value = new Map(choices.value).set(key, items)
        }

        loadNext()
      })
    }
  }

  watch(
    () => listHlsSources(getPosts()),
    sources => {
      const current = new Set(sources.map(hlsKey))

      pending.clear()

      for (const key of choices.value.keys()) {
        if (!current.has(key)) {
          choices.value.delete(key)
        }
      }

      for (const source of sources) {
        const key = hlsKey(source)

        if (!choices.value.has(key) && !active.has(key)) {
          pending.set(key, source)
        }
      }

      loadNext()
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    disposed = true
  })

  return choices
}
