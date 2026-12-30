import { PREFERENCE_SECTIONS } from '~/features/preferences/constants/sections'
import { COMMAND_LABELS } from './catalog'

/**
 * Physical letter K also works when Option produces a different character.
 */
export const DEFAULT_SHORTCUT = 'Alt+K'

/**
 * Match translation keys to executable IDs without constructing a fake page.
 * Settings links that already have dedicated commands appear only once.
 */
export const BINDABLE_COMMANDS = [
  ...Object.entries(COMMAND_LABELS)
    .filter(([key]) => !['settingsSuffix', 'following'].includes(key))
    // Computed keys can move during linting. Keep the original ID order for tied results.
    .sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([key, label]) => ({
      id: key === 'changes' ? 'relationshipChanges' : key,
      isSettings: false,
      label,
    })),
  ...PREFERENCE_SECTIONS.filter(
    section => !['shortcuts', 'help'].includes(section.id),
  ).map(section => ({
    id: `settings-${section.id}`,
    isSettings: true,
    label: section.label,
  })),
  {
    id: 'settings-support',
    isSettings: false,
    label: 'sponsor.title',
  } as const,
]

/**
 * Show these commands first in shortcut settings, in this order.
 */
export const COMMON_COMMAND_IDS = [
  'bookmarks',
  'downloads',
  'history',
  'clean',
  'download',
  'media',
  'reader',
  'settings',
]

/**
 * Identify the palette trigger separately from individual command assignments.
 */
export const PALETTE_COMMAND_ID = 'palette'
