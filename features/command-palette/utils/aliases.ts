import {
  MAX_ALIAS_CODE_POINTS,
  MAX_ALIASES_PER_COMMAND,
} from '../constants/aliases'
import { CATEGORY_TOKENS } from '../constants/categories'
import { BINDABLE_COMMANDS } from '../constants/shortcuts'
import { normalizeQuery } from './search'
import { getCommandKey } from './toggles'

/**
 * Commands eligible for local search aliases, including settings destinations.
 */
const COMMAND_IDS = new Set(BINDABLE_COMMANDS.map(item => item.id))

/**
 * Validate a complete edit before overwriting previously saved aliases.
 * @param text - Comma-separated names from the editor.
 * @returns Distinct names, an empty list to clear, or undefined for invalid input.
 */
export function parseAliases(text: string) {
  const names = new Map<string, string>()

  for (const part of text.split(/[,，、]/)) {
    const name = part.trim()
    const key = normalizeQuery(name)

    if (!key || names.has(key)) {
      continue
    }

    // Category tokens must remain distinguishable from user-defined names.
    if (
      names.size >= MAX_ALIASES_PER_COMMAND
      || [...name].length > MAX_ALIAS_CODE_POINTS
      || CATEGORY_TOKENS.some(({ prefix }) => name.startsWith(prefix))
      || /[\r\n]/.test(name)
    ) {
      return
    }

    names.set(key, name)
  }

  return [...names.values()]
}

/**
 * Discard unknown identifiers and malformed values from local extension storage.
 * @param value - Untrusted alias dictionary.
 * @returns Searchable names keyed by the shared toggle identifier.
 */
export function getCommandAliases(value: unknown) {
  const aliases: Record<string, string[]> = {}

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [id, names] of Object.entries(value)) {
      if (
        COMMAND_IDS.has(id)
        && Array.isArray(names)
        && names.length <= MAX_ALIASES_PER_COMMAND
        && names.every(name => typeof name === 'string')
      ) {
        const valid = parseAliases(names.join(','))

        if (valid?.length) {
          aliases[getCommandKey(id)] = valid
        }
      }
    }
  }

  return aliases
}
