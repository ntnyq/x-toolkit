import { onScopeDispose, shallowRef, watch } from 'vue'
import { MAX_CONCURRENT_HLS_LOOKUPS } from '../constants'
import { getHlsKey, listHlsSources, readHlsChoices } from '../utils/hlsChoices'
import type { HlsVideoIdentity } from '~/schemas/replay/video'
import type { MediaPost } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

/**
 * Loads renditions for visible videos and discards stale lookup results.
 *
 * @param getPosts - Supplies the current posts whenever the list changes.
 * @returns A reactive map with no entry while pending and an empty list on lookup failure.
 */
export function useHlsChoices(getPosts: () => MediaPost[]) {
  const choices = shallowRef(new Map<string, ReplayRendition[]>())

  const pending = new Map<string, HlsVideoIdentity>()
  const active = new Set<string>()
  let isDisposed = false

  function loadNext() {
    if (isDisposed) {
      return
    }

    while (pending.size && active.size < MAX_CONCURRENT_HLS_LOOKUPS) {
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
          !isDisposed
          && listHlsSources(getPosts()).some(item => getHlsKey(item) === key)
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
      const current = new Set(sources.map(getHlsKey))

      pending.clear()

      for (const key of choices.value.keys()) {
        if (!current.has(key)) {
          choices.value.delete(key)
        }
      }

      for (const source of sources) {
        const key = getHlsKey(source)

        if (!choices.value.has(key) && !active.has(key)) {
          pending.set(key, source)
        }
      }

      loadNext()
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    isDisposed = true
  })

  return choices
}
