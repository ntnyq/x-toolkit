import { DEFAULT_PANEL_SHORTCUT } from '~/constants/keyboard'
import { getBinding } from '~/utils/keyboard'
import type { KeyInput } from '~/types/keyboard'

/**
 * Distinguish reserved browser and download shortcuts from unsupported formats.
 * @param value - Recorded or persisted binding.
 * @returns A localized error key or undefined for an available binding.
 */
export function getShortcutError(value: unknown) {
  if (typeof value !== 'string' || !/^Alt\+(?:Shift\+)?[A-Z0-9]$/.test(value)) {
    return 'commandPalette.unsupported'
  }

  if (value === DEFAULT_PANEL_SHORTCUT || /^Alt\+[DEF0-9]$/.test(value)) {
    return 'commandPalette.conflict'
  }
}

/**
 * Exclude the download panel and common browser menu, location and tab shortcuts.
 * Player controls use unmodified keys and AI bindings stay inside editors.
 * @param value - Recorded or persisted binding.
 * @returns Whether the combination is available for page-wide use.
 */
export function isShortcut(value: unknown): value is string {
  return !getShortcutError(value)
}

/**
 * Ignore repeated keys, composition and shortcuts already handled by another surface.
 * @param event - Keydown from the top-level window.
 * @param shortcut - Validated physical binding.
 * @returns Whether the event can toggle the palette.
 */
export function matchesShortcut(
  event: KeyInput & Pick<KeyboardEvent, 'repeat'>,
  shortcut: string,
) {
  return (
    !event.defaultPrevented
    && !event.repeat
    && !event.isComposing
    && event.key !== 'Process'
    && !event.ctrlKey
    && !event.metaKey
    && event.altKey
    && getBinding(event) === shortcut
  )
}

/**
 * Inspect the composed path to cover nested reply editors and shadow inputs.
 * @param path - Event targets from the focused control to the window.
 * @returns Whether an editor owns the keystroke.
 */
export function isEditing(path: EventTarget[]) {
  return path.some(
    node =>
      node instanceof HTMLElement
      && (node.isContentEditable
        || node.matches(
          'input, textarea, select, [popover], [data-composer], [role="textbox"], [role="searchbox"], [role="combobox"]',
        )),
  )
}

/**
 * Keep candidate navigation, confirmation and cancellation inside the IME.
 * Stop propagation before Listbox and Dialog handlers, preserving native defaults.
 * @param event - Captured keydown within the palette.
 * @param isComposing - Whether compositionstart is still awaiting compositionend.
 */
export function guardComposition(
  event: Pick<KeyboardEvent, 'isComposing' | 'key' | 'stopPropagation'>,
  isComposing = false,
) {
  if (isComposing || event.isComposing || event.key === 'Process') {
    event.stopPropagation()
  }
}
