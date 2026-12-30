import type { KeyInput } from '~/types/keyboard'

/**
 * Use physical letter codes for Option combinations on international keyboards.
 * @param event - Keyboard event from a shortcut recorder or command handler.
 * @returns Physical letter or digit with Alt and Shift modifiers, or the original key.
 */
export function getBinding(event: KeyInput) {
  const key = /^(?:Key[A-Z]|Digit\d)$/.test(event.code)
    ? event.code.replace(/^(?:Key|Digit)/, '')
    : event.key

  return [event.altKey && 'Alt', event.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+')
}
