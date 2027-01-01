import { useEventListener } from '@vueuse/core'
import { nextTick } from 'vue'
import { ASSISTANT_MODES } from '../constants/modes'
import { findCommand } from '../utils/actions'
import type { AssistantProps } from '../types'
import type { useAssistantGeneration } from './useAssistantGeneration'

/**
 * Inputs scoped to the mounted assistant panel.
 */
interface UseAssistantShortcutsOptions {
  /**
   * Live panel properties.
   */
  props: AssistantProps
  /**
   * Write the selected candidate into the active editor.
   */
  apply: () => void
  /**
   * Dismiss the current panel.
   */
  close: () => void
  /**
   * Generation state for the focused editor.
   */
  generation: ReturnType<typeof useAssistantGeneration>
}
/**
 * Route trusted shortcuts on the editor and candidate list.
 * @param options - Dependencies for this editor instance.
 * @returns Editor-local state and handlers.
 */
export function useAssistantShortcuts(options: UseAssistantShortcutsOptions) {
  const { props, apply, close, generation } = options
  const {
    prefs,
    batch,
    resultsRef,
    isOpen,
    pending,
    cancelGeneration,
    replacement,
    index,
    capture,
    regenerate,
    generate,
    mode,
    isComposing,
  } = generation

  useEventListener(
    props.readOnly ? null : props.editor,
    'keydown',
    handleKey,
    true,
  )

  useEventListener(props.editor, 'compositionstart', handleComposition)
  useEventListener(props.editor, 'compositionend', handleComposition)

  /**
   * Suppress generation during an IME session.
   * @param event - Composition boundary.
   */
  function handleComposition(event: Event) {
    isComposing.value = event.type === 'compositionstart'
  }

  /**
   * Handle shortcuts only on the focused editor or candidate list.
   * @param event - Native key event from the active surface.
   */
  function handleKey(event: KeyboardEvent) {
    if (!event.isTrusted || isComposing.value) {
      return
    }

    const command = findCommand(event, prefs.value)

    if (!command) {
      return
    }

    const isNavigating = ['previous', 'next', 'replace'].includes(command)

    if (isNavigating && (!batch.value || event.target !== resultsRef.value)) {
      return
    }

    if (command === 'cancel' && !isOpen.value) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    if (command === 'cancel') {
      if (pending.value && batch.value) {
        cancelGeneration()
      } else {
        close()
      }

      return
    }

    if (isNavigating && batch.value) {
      if (command === 'replace') {
        apply()
      } else {
        replacement.value = undefined
        index.value =
          (index.value
            + batch.value.items.length
            + (command === 'next' ? 1 : -1))
          % batch.value.items.length
        nextTick(() =>
          resultsRef.value?.children[index.value]?.scrollIntoView({
            block: 'nearest',
          }),
        )
      }

      return
    }

    if (event.repeat || pending.value) {
      return
    }

    if (event.currentTarget === props.editor) {
      capture()
    }

    if (command === 'regenerate') {
      regenerate()
    } else {
      generate(
        event.currentTarget === props.editor
          ? ASSISTANT_MODES.rewrite
          : mode.value,
      )
    }
  }

  return {
    handleKey,
  }
}
