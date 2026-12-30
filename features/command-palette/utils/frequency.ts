import { BINDABLE_COMMANDS } from '../constants/shortcuts'
import { getCommandIds } from './pins'
import { getCommandKey } from './toggles'
import type { CommandContext, CommandScope } from '../types'

/**
 * Select a fixed category from available targets without storing page identity.
 * @param context - Targets verified for this invocation of the palette.
 * @returns Media controls take precedence over the underlying page.
 */
export function getCommandScope(context: CommandContext) {
  if (context.collectPhoto) {
    return 'photo'
  }

  if (context.player) {
    return 'player'
  }

  if (context.post) {
    return context.post.focused ? 'focused' : 'post'
  }

  return context.profile ? 'profile' : 'general'
}

/**
 * Preserve existing global totals alongside per-category counts in one write.
 * @param counts - Latest local totals across tabs.
 * @param scope - Category of the selected command before execution.
 * @param id - Stable registry identifier.
 * @returns Updated snapshot including both counters.
 */
export function incrementCommandCounts(
  counts: Record<string, number>,
  scope: CommandScope,
  id: string,
) {
  const command = getCommandKey(id)
  const key = `${scope}:${command}`

  return {
    ...counts,
    [command]: (counts[command] ?? 0) + 1,
    [key]: (counts[key] ?? 0) + 1,
  }
}

/**
 * Keep a small newest-first list without recording page identity or timestamps.
 * @param value - Untrusted local history.
 * @param id - Newly completed command, omitted when loading preferences.
 * @returns At most five unique command identifiers.
 */
export function getRecentCommands(value: unknown, id?: string) {
  const ids = getCommandIds(value)

  const command = id && getCommandKey(id)

  return (
    command ? [command, ...ids.filter(key => key !== command)] : ids
  ).slice(0, 5)
}

/**
 * Exclude scoped counters and removed actions from the totals shown in settings.
 * @param usage - Stored global and per-context counts.
 * @returns Known actions with positive counts, most used first.
 */
export function getCommandStats(usage: Record<string, number>) {
  return BINDABLE_COMMANDS.flatMap(item => {
    const count = usage[item.id] ?? 0

    return Number.isSafeInteger(count) && count > 0 ? [{ ...item, count }] : []
  }).sort((a, b) => b.count - a.count)
}

/**
 * Accept only positive integer counters from local extension storage.
 * @param value - Untrusted global and scoped counters.
 * @returns Counts suitable for sorting and incrementing.
 */
export function getCommandCounts(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const counts: Record<string, number> = {}

  for (const [name, count] of Object.entries(value)) {
    if (Number.isSafeInteger(count) && count > 0) {
      const offset = name.lastIndexOf(':') + 1
      const key = name.slice(0, offset) + getCommandKey(name.slice(offset))

      counts[key] = (counts[key] ?? 0) + count
    }
  }

  return counts
}
