import {
  COMMAND_CATEGORY_RULES,
  DEFAULT_COMMAND_CATEGORY,
} from '../constants/categories'
import { BINDABLE_COMMANDS, PALETTE_COMMAND_ID } from '../constants/shortcuts'
import { isShortcut } from './shortcut'
import { getCommandKey } from './toggles'

/**
 * Reject unknown commands, reserved keys and duplicate assignments on read.
 * @param value - Local extension storage, possibly from a previous version.
 * @param shortcut - The palette trigger always takes precedence.
 * @returns Valid command IDs mapped to physical key combinations.
 */
export function getCommandBindings(value: unknown, shortcut: string) {
  const bindings: Record<string, string> = {}

  if (!value || typeof value !== 'object') {
    return bindings
  }

  const used = new Set([shortcut])

  for (const { id } of BINDABLE_COMMANDS) {
    const key = Object.getOwnPropertyDescriptor(value, id)?.value

    if (isShortcut(key) && !used.has(key)) {
      bindings[id] = key
      used.add(key)
    }
  }

  // A single legacy assignment now toggles in either direction.
  for (const [id, key] of Object.entries(bindings)) {
    const primary = getCommandKey(id)

    if (primary !== id && !bindings[primary]) {
      bindings[primary] = key
      delete bindings[id]
    }
  }

  return bindings
}

/**
 * Reject collisions in either direction while allowing an unchanged recording.
 * @param bindings - Current command shortcuts.
 * @param shortcut - Current palette trigger.
 * @param key - New valid key combination.
 * @param id - Command being edited, omitted for the palette trigger.
 * @returns Whether another recorder owns the key.
 */
export function hasBindingConflict(
  bindings: Record<string, string>,
  shortcut: string | undefined,
  key: string,
  id?: string,
) {
  return !!findBindingOwner(bindings, shortcut, key, id)
}

/**
 * Resolve an existing assignment, excluding the recorder's own key.
 * @param bindings - Current validated command assignments.
 * @param shortcut - Palette trigger.
 * @param key - Proposed combination.
 * @param id - Command being edited, omitted for the palette.
 * @returns The command ID or the palette sentinel when occupied.
 */
export function findBindingOwner(
  bindings: Record<string, string>,
  shortcut: string | undefined,
  key: string,
  id?: string,
) {
  if (id && shortcut === key) {
    return PALETTE_COMMAND_ID
  }

  return Object.keys(bindings).find(
    other => other !== id && bindings[other] === key,
  )
}

/**
 * Classify by stable command identity even when the current page lacks its target.
 * @param id - Registered command identifier.
 * @returns Translation key for the command's settings filter.
 */
export function getCommandCategory(id: string) {
  for (const rule of COMMAND_CATEGORY_RULES) {
    const ids: readonly string[] = rule.ids

    if (('prefix' in rule && id.startsWith(rule.prefix)) || ids.includes(id)) {
      return rule.label
    }
  }

  return DEFAULT_COMMAND_CATEGORY
}
