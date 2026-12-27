import { browser } from '#imports'

/**
 * Releases a browser listener when its extension context still allows API calls.
 *
 * @param stop - The browser listener's cleanup callback.
 * @throws When cleanup fails for a reason other than extension invalidation.
 */
export function stopExtensionListener(stop: () => void) {
  // Chrome can remove the API namespaces entirely before WXT runs cleanup.
  if (!browser.runtime && !browser.storage) {
    return
  }

  try {
    stop()
  } catch (error) {
    if (
      !(error instanceof Error)
      || error.message !== 'Extension context invalidated.'
    ) {
      throw error
    }
  }
}
