import { i18n } from '#i18n'
import { BINDABLE_COMMANDS } from '../constants/shortcuts'
import { getToggleTitle } from './toggles'

/**
 * Format the same localized target in the recorder and conflict notice.
 * @param id - Command ID or the palette trigger identifier.
 * @returns The palette title for a trigger or an unavailable command.
 */
export function getCommandTitle(id: string) {
  const item = BINDABLE_COMMANDS.find(entry => entry.id === id)

  return item
    ? (getToggleTitle(id) ?? i18n.t(item.label))
        + (item.isSettings ? ` · ${i18n.t('common.settings')}` : '')
    : i18n.t('commandPalette.title')
}
