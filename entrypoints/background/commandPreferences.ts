import { browser } from '#imports'
import { DEFAULT_SHORTCUT } from '~/features/command-palette/constants/shortcuts'
import {
  COMMAND_LOCK,
  CONFIG_KEYS,
  USAGE_KEYS,
} from '~/features/command-palette/constants/storage'
import { getCommandAliases } from '~/features/command-palette/utils/aliases'
import {
  getCommandBindings,
  hasBindingConflict,
} from '~/features/command-palette/utils/bindings'
import {
  getCommandCounts,
  getRecentCommands,
  incrementCommandCounts,
} from '~/features/command-palette/utils/frequency'
import {
  getCommandIds,
  getPinHistory,
} from '~/features/command-palette/utils/pins'
import { isShortcut } from '~/features/command-palette/utils/shortcut'
import { getCommandKey } from '~/features/command-palette/utils/toggles'
import type { CommandChange } from '~/features/command-palette/types'

/**
 * Serialize the full read-modify-write operation across tabs and settings pages.
 * @param change - Narrow request checked by the background router.
 * @returns False for a stale assignment or shortcut collision.
 */
export function updateCommand(change: CommandChange) {
  return navigator.locks.request(COMMAND_LOCK, async () => {
    const values = await browser.storage.local.get(
      change.action === 'record' ? USAGE_KEYS : CONFIG_KEYS,
    )
    const patch: Record<string, unknown> = {}

    if (change.action === 'record') {
      if (values['commandFrequency'] === true) {
        patch['commandCounts'] = incrementCommandCounts(
          getCommandCounts(values['commandCounts']),
          change.scope,
          change.id,
        )
      }

      if (values['commandRecentEnabled'] === true) {
        patch['recentCommands'] = getRecentCommands(
          values['recentCommands'],
          change.id,
        )
      }
    } else if (change.action === 'bind' || change.action === 'trigger') {
      const trigger = values['commandShortcut']
      const key = isShortcut(trigger) ? trigger : DEFAULT_SHORTCUT
      const bindings = getCommandBindings(values['commandBindings'], key)
      const id = change.action === 'bind' ? change.id : undefined

      // A stale recorder must not replace a more recent assignment on the same row.
      const current = id ? (bindings[id] ?? '') : key

      if (current !== change.previous && current !== change.value) {
        return false
      }

      if (change.value && hasBindingConflict(bindings, key, change.value, id)) {
        return false
      }

      if (id) {
        if (change.value) {
          bindings[id] = change.value
        } else {
          delete bindings[id]
        }

        patch['commandBindings'] = bindings
      } else {
        patch['commandShortcut'] = change.value
      }
    } else {
      const id = getCommandKey(change.id)

      if (change.action === 'alias') {
        const aliases = getCommandAliases(values['commandAliases'])

        if (change.names.length) {
          aliases[id] = change.names
        } else {
          delete aliases[id]
        }

        patch['commandAliases'] = aliases
      } else {
        const update = (ids: string[]) => {
          if (change.value === ids.includes(id)) {
            return ids
          }

          return change.value ? [id, ...ids] : ids.filter(key => key !== id)
        }

        if (change.action === 'hide') {
          patch['hiddenCommands'] = update(
            getCommandIds(values['hiddenCommands']),
          )
        } else {
          const pins = getCommandIds(values['pinnedCommands'])

          patch['pinnedCommands'] = update(pins)
          patch['commandPinHistory'] = update(
            getPinHistory(pins, values['commandPinHistory']),
          )
        }
      }
    }

    if (Object.keys(patch).length) {
      await browser.storage.local.set(patch)
    }

    return true
  })
}
