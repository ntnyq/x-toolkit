import { createSharedComposable } from '@vueuse/core'
import { i18n } from '#i18n'
import { stopExtensionListener } from '~/utils/extension/context'
import {
  readDownloadPreferences,
  watchDownloadPreferences,
} from '../utils/downloadPreferences'
import { normalizePreferences } from '../utils/preferences'
import type { DownloadPreferences } from '../types'

/**
 * Shares normalized preferences and their storage updates across consumers
 * on the same extension surface.
 */
export const useDownloadPreferences = createSharedComposable(() => {
  const preferences = shallowRef(normalizePreferences({}))
  const isReady = shallowRef(false)
  const preferenceError = shallowRef('')

  // Storage updates that arrive during the initial read take precedence over its snapshot.
  const changes: Partial<DownloadPreferences> = {}
  let isDisposed = false
  const stopWatchers = watchDownloadPreferences((key, value) => {
    if (isDisposed) {
      return
    }

    const next = normalizePreferences({ ...preferences.value, [key]: value })

    if (!isReady.value) {
      Object.assign(changes, { [key]: next[key] })
    }

    preferences.value = next
  })

  readDownloadPreferences()
    .then(value => {
      if (isDisposed) {
        return
      }

      preferences.value = { ...value, ...changes }
      isReady.value = true
    })
    .catch(() => {
      if (!isDisposed) {
        preferenceError.value = i18n.t('settings.readFailed')
      }
    })

  onScopeDispose(() => {
    isDisposed = true
    stopWatchers.forEach(stopExtensionListener)
  })

  return {
    preferences: readonly(preferences),
    isReady: readonly(isReady),
    preferenceError: readonly(preferenceError),
  }
})
