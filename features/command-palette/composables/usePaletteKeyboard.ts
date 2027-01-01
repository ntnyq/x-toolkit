import { shallowRef } from 'vue'
import { canKeepOpen } from '../utils/commands'
import { guardComposition } from '../utils/shortcut'

/**
 * Inputs for command navigation and input composition.
 */
interface UsePaletteKeyboardOptions {
  /**
   * Return to the list after editing.
   */
  finishEdit: () => void
  /**
   * Open the context menu.
   */
  openActions: (id: string) => void
  /**
   * Start recording a keyboard shortcut.
   */
  editShortcut: (id: string) => void
  /**
   * Toggle the highlighted command pin.
   */
  pinRow: (id: string) => void
  /**
   * Forward the original trusted event to the action.
   */
  execute: (
    id: string,
    event: KeyboardEvent,
    retrying?: boolean,
    keepOpen?: boolean,
  ) => void
}

/**
 * Manage command navigation and input composition.
 * @param options - State shared with the owning component.
 * @returns State and handlers scoped to this component.
 */
export function usePaletteKeyboard(options: UsePaletteKeyboardOptions) {
  const { finishEdit, openActions, editShortcut, pinRow, execute } = options
  /**
   * Suspend result navigation while editing the selected command.
   */
  const editingId = shallowRef('')
  /**
   * Suppress duplicate submissions until the background acknowledges navigation.
   */
  const isRunning = shallowRef(false)

  /**
   * Track the IME session across browsers that clear isComposing on the final key.
   */
  let isComposing = false

  /**
   * Hold search updates until the IME commits its text.
   */
  function handleCompositionStart() {
    isComposing = true
  }

  /**
   * Shift+Enter changes the pin without executing the command.
   * Reka normally converts Enter to an untrusted click. Execute the highlighted
   * row with the original keyboard event so post actions keep their trust checks.
   * @param event - Key pressed inside the palette.
   */
  function handleKeydown(event: KeyboardEvent) {
    guardComposition(event, isComposing)

    if (editingId.value) {
      if (event.key === 'Escape' && !event.isComposing && !isComposing) {
        event.preventDefault()
        event.stopPropagation()
        finishEdit()
      }

      return
    }

    if (
      !['Enter', 'F2', 'F10', 'ContextMenu'].includes(event.key)
      || (event.key === 'F10' && !event.shiftKey)
      || event.isComposing
      || isComposing
      || event.altKey
      || (event.key !== 'Enter' && (event.ctrlKey || event.metaKey))
      || !(event.target instanceof HTMLInputElement)
    ) {
      return
    }

    const row = event.target
      .closest('[data-slot="command"]')
      ?.querySelector<HTMLElement>('[data-command-id][data-highlighted]')
    const { commandId: id } = row?.dataset ?? {}

    if (id) {
      event.preventDefault()
      event.stopPropagation()

      if (!event.repeat && event.isTrusted && !isRunning.value) {
        if (event.key === 'F10' || event.key === 'ContextMenu') {
          openActions(id)
        } else if (event.key === 'F2') {
          editShortcut(id)
        } else if (event.ctrlKey || event.metaKey) {
          if (!event.shiftKey && canKeepOpen(id)) {
            execute(id, event, false, true)
          }
        } else if (event.shiftKey) {
          pinRow(id)
        } else {
          execute(id, event)
        }
      }
    }
  }

  /**
   * Intercept preedit input before the listbox filters incomplete text.
   * @param event - Input from the search field inside the shadow dialog.
   */
  function handleInput(event: Event) {
    if (isComposing) {
      event.stopPropagation()
    }
  }

  /**
   * Reka reads the composition event target on the next tick, when the shadow
   * boundary has cleared it. Dispatch the committed value synchronously instead.
   * @param event - Final composition event from the search field.
   */
  function handleCompositionEnd(event: CompositionEvent) {
    isComposing = false

    if (event.target instanceof HTMLInputElement) {
      event.target.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  return {
    editingId,
    isRunning,
    handleKeydown,
    handleInput,
    handleCompositionEnd,
    handleCompositionStart,
  }
}
