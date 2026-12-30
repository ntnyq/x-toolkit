import { i18n } from '#i18n'
import { DEFAULT_PANEL_SHORTCUT } from '~/constants/keyboard'
import { getBinding } from '~/utils/keyboard'
import { findBindingOwner } from '../utils/bindings'
import { getShortcutError } from '../utils/shortcut'
import { getCommandTitle } from '../utils/title'
import { useShortcut } from './useShortcut'

/**
 * Use the same physical keys, conflict details and persistence in both editors.
 * @returns Recorder state and handlers for an individual command or the palette.
 */
export function useShortcutRecorder() {
  const { bindings, shortcut, save, hasError, isEnabled, isReady } =
    useShortcut()
  const errorId = shallowRef<string>()
  const attemptedKey = shallowRef('')
  const isRecording = shallowRef(false)
  const owner = computed(() =>
    findBindingOwner(
      bindings.value,
      shortcut.value,
      attemptedKey.value,
      errorId.value,
    ),
  )
  const shortcutError = computed(() => {
    const key = attemptedKey.value

    if (!key) {
      return ''
    }

    const error = getShortcutError(key)

    if (error === 'commandPalette.unsupported') {
      return i18n.t(error)
    }

    if (key === DEFAULT_PANEL_SHORTCUT) {
      return i18n.t('commandPalette.occupied', [key, i18n.t('panel.toggle')])
    }

    if (error) {
      return i18n.t('commandPalette.reserved', [key])
    }

    if (!owner.value) {
      return ''
    }

    return i18n.t('commandPalette.occupied', [
      key,
      getCommandTitle(owner.value),
    ])
  })

  /**
   * Clear transient errors before switching recorders.
   */
  function resetError() {
    attemptedKey.value = ''
    errorId.value = undefined
  }

  /**
   * Reject conflicts before saving, leaving both assignments intact.
   * @param key - Physical combination or an empty string to clear a command.
   * @param id - Omitted for the palette trigger.
   * @returns Whether the write was acknowledged.
   */
  async function assign(key: string, id?: string) {
    if (isRecording.value || !isReady.value) {
      return false
    }

    errorId.value = id
    attemptedKey.value = key

    if (shortcutError.value) {
      return false
    }

    isRecording.value = true

    try {
      await save(key, id)

      if (!hasError.value) {
        resetError()

        return true
      }

      return false
    } finally {
      isRecording.value = false
    }
  }

  /**
   * Preserve composition, navigation and cancellation in the read-only input.
   * @param event - Key pressed in the recorder.
   * @param id - Command being edited, omitted for the palette.
   * @returns A pending save only for recording or clearing a combination.
   */
  function handleRecord(event: KeyboardEvent, id?: string) {
    if (
      !event.isTrusted
      || event.isComposing
      || event.repeat
      || [
        'Tab',
        'Alt',
        'Control',
        'Meta',
        'Shift',
        'Escape',
        'Process',
      ].includes(event.key)
    ) {
      return
    }

    event.preventDefault()

    if (id && ['Backspace', 'Delete'].includes(event.key)) {
      return assign('', id)
    }

    return assign(
      event.ctrlKey || event.metaKey ? 'unsupported' : getBinding(event),
      id,
    )
  }

  return {
    bindings,
    shortcut,
    save,
    hasError,
    isEnabled,
    isReady,
    owner,
    errorId,
    shortcutError,
    resetError,
    assign,
    handleRecord,
    isRecording,
  }
}
