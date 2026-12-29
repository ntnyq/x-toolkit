import { useEventListener } from '@vueuse/core'
import { isEditing, matchesShortcut } from '../utils/shortcut'
import { useShortcut } from './useShortcut'

/**
 * Context owned by the content script.
 */
interface UseCommandPaletteOptions {
  /**
   * Other extension surfaces that already own keyboard input.
   */
  isBlocked: () => boolean
  /**
   * Current route for dismissing stale actions.
   */
  getPageUrl: () => string
}

/**
 * Keep one capture listener for the lifetime of the shadow application.
 * @param options - Reactive route and modal ownership.
 * @returns Dialog visibility and actions for managing focus.
 */
export function useCommandPalette(options: UseCommandPaletteOptions) {
  /**
   * Observe changes from options without reloading the page.
   */
  const { shortcut, isEnabled } = useShortcut()
  /**
   * Mount the search UI only while the palette is visible.
   */
  const isPaletteOpen = shallowRef(false)
  /**
   * Element focused immediately before opening the dialog.
   */
  let previousFocus: HTMLElement | undefined

  /**
   * Release the dialog before returning focus to the page.
   */
  function closePalette() {
    if (!isPaletteOpen.value) {
      return
    }

    isPaletteOpen.value = false
    const target = previousFocus

    previousFocus = undefined
    nextTick(() => target?.focus({ preventScroll: true }))
  }

  watch([options.getPageUrl, isEnabled], () => {
    closePalette()
  })
  useEventListener(
    window,
    'keydown',
    event => {
      if (
        !isEnabled.value
        || !shortcut.value
        || !matchesShortcut(event, shortcut.value)
      ) {
        return
      }

      const path = event.composedPath()

      if (!isPaletteOpen.value && (isEditing(path) || options.isBlocked())) {
        return
      }

      event.preventDefault()
      event.stopImmediatePropagation()

      if (isPaletteOpen.value) {
        closePalette()
      } else {
        previousFocus = path[0] instanceof HTMLElement ? path[0] : undefined
        isPaletteOpen.value = true
      }
    },
    { capture: true },
  )

  /**
   * Let the media panel take focus after the dialog unmounts.
   */
  function releaseFocus() {
    previousFocus = undefined
  }

  return {
    isPaletteOpen,
    closePalette,
    releaseFocus,
  }
}
