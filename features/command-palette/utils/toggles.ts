import { i18n } from '#i18n'
import { COMMAND_LABELS } from '../constants/catalog'
import { TOGGLES } from '../constants/toggles'

/**
 * Resolve an action to its persistent identity, including legacy inverse IDs.
 * @param id - Directional command identifier.
 * @returns Shared key for a toggle, otherwise the original identifier.
 */
export function getCommandKey(id: string): string {
  return TOGGLES.find(([, reverse]) => reverse === id)?.[0] ?? id
}

/**
 * Return the opposite action for label matching and existing paired shortcuts.
 * @param id - Live command or preference key.
 * @returns The opposite identifier when this command is reversible.
 */
export function getPartner(id: string) {
  const pair = TOGGLES.find(([first, second]) => id === first || id === second)

  return pair && (pair[0] === id ? pair[1] : pair[0])
}

/**
 * Name both actions when no live page state is available.
 * @param id - Persistent shortcut identifier.
 * @returns Combined label for reversible commands only.
 */
export function getToggleTitle(id: string) {
  const pair = TOGGLES.find(([first]) => first === id)

  return pair?.map(key => i18n.t(COMMAND_LABELS[key])).join(' / ')
}

/**
 * Keep both directional bindings when a user previously assigned both.
 * @param id - Live action.
 * @param bindings - Validated shortcuts shared between tabs.
 * @returns Recorder ID for the displayed direction.
 */
export function getBindingKey(id: string, bindings: Record<string, string>) {
  return bindings[id] ? id : getCommandKey(id)
}
