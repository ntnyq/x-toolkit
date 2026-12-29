import { createSharedComposable } from '@vueuse/core'
import { normalizePostBarPreferences } from '~/schemas/preference/postBar'
import { stopExtensionListener } from '~/utils/extension/context'
import { postBarSetting } from '../utils/postBarPreferences'

/**
 * Share one storage subscription across post controls and the layout editor.
 */
export const usePostBarPreferences = createSharedComposable(() => {
  const postBar = shallowRef(normalizePostBarPreferences({}))
  const isReady = shallowRef(false)
  const hasReadError = shallowRef(false)

  // A live change supersedes a pending initial read, including a failed read.
  const stop = postBarSetting.watch(value => {
    postBar.value = normalizePostBarPreferences(value)
    isReady.value = true
    hasReadError.value = false
  })

  onScopeDispose(() => stopExtensionListener(stop))

  postBarSetting
    .getValue()
    .then(value => {
      if (!isReady.value) {
        postBar.value = normalizePostBarPreferences(value)
        isReady.value = true
      }
    })
    .catch(() => {
      hasReadError.value = !isReady.value
    })

  return {
    postBar: readonly(postBar),
    isReady: readonly(isReady),
    hasReadError: readonly(hasReadError),
  }
})
