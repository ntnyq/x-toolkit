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
   * Dispatch a trusted key while browser user activation is still available.
   */
  runShortcut: (id: string, event: KeyboardEvent) => void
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
  const { shortcut, bindings, isEnabled } = useShortcut()
  /**
   * Load the command runner only for users with explicit assignments.
   */
  const hasBindings = computed(
    () => isEnabled.value && Object.keys(bindings.value).length > 0,
  )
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
        !event.isTrusted
        || !event.altKey
        || !isEnabled.value
        || !shortcut.value
      ) {
        return
      }

      const path = event.composedPath()

      // The recorder must see the palette trigger to explain a collision.
      if (
        isPaletteOpen.value
        && path.some(
          node =>
            node instanceof HTMLElement
            && Object.hasOwn(node.dataset, 'shortcutRecorder'),
        )
      ) {
        return
      }

      if (!isPaletteOpen.value && (isEditing(path) || options.isBlocked())) {
        return
      }

      if (!matchesShortcut(event, shortcut.value)) {
        if (!isPaletteOpen.value) {
          const entry = Object.entries(bindings.value).find(([, key]) =>
            matchesShortcut(event, key),
          )

          if (entry) {
            options.runShortcut(entry[0], event)
          }
        }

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
    bindings,
    hasBindings,
    isPaletteOpen,
    closePalette,
    releaseFocus,
  }
}
