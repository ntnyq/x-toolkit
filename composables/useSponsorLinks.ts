import { createSharedComposable } from '@vueuse/core'
import { storage } from '#imports'
import { stopExtensionListener } from '~/utils/extension/context'

/**
 * Visibility of links to the permanent support card on this device.
 */
const sponsorLinks = storage.defineItem<boolean>('local:showSponsorLinks', {
  fallback: true,
})

/**
 * Share one local storage subscription per extension context.
 * @returns Link visibility and controls for the switch in About.
 */
export const useSponsorLinks = createSharedComposable(() => {
  // Wait for storage before rendering links to avoid flashing hidden buttons.
  const showSponsorLinks = shallowRef(false)
  const isBusy = shallowRef(true)
  const hasError = shallowRef(false)

  let hasChanged = false

  const stop = sponsorLinks.watch(value => {
    hasChanged = true
    showSponsorLinks.value = value !== false
    hasError.value = false
  })

  onScopeDispose(() => {
    stopExtensionListener(stop)
  })

  sponsorLinks
    .getValue()
    .then(value => {
      if (!hasChanged) {
        showSponsorLinks.value = value !== false
      }
    })
    .finally(() => {
      isBusy.value = false
    })
    .catch(() => {
      hasError.value = !hasChanged
    })

  /**
   * Keep the previous switch state if the local write fails.
   * @param visible - Whether to show links outside the support card.
   */
  async function setSponsorLinks(visible: boolean) {
    if (isBusy.value) {
      return
    }

    isBusy.value = true

    try {
      await sponsorLinks.setValue(visible)
      showSponsorLinks.value = visible
      hasError.value = false
    } catch {
      hasError.value = true
    } finally {
      isBusy.value = false
    }
  }

  return {
    showSponsorLinks,
    isBusy,
    hasError,
    setSponsorLinks,
  }
})
