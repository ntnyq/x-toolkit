import { i18n } from '#i18n'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { activeLocale } from '~/utils/language'
import { COMMAND_ALIASES } from '../constants/catalog'
import { CATEGORY_TOKENS } from '../constants/categories'
import { SEARCH_RANK } from '../constants/search'
import { BINDABLE_COMMANDS } from '../constants/shortcuts'
import { getCommandCategory } from './bindings'
import { findCommandMatch, getCommandIndex, normalizeQuery } from './search'
import { getCommandKey } from './toggles'
import type { CommandContext } from '../types'

/**
 * Parse only a complete, localized category token at the start of the query.
 * @param input - Unmodified search box text, possibly containing an X handle.
 * @returns Category controls, selected category and remaining search terms.
 */
export function getCategorySearch(input: string) {
  const categories = CATEGORY_TOKENS.map(({ key, prefix, label }) => ({
    key,
    token: prefix + i18n.t(label),
  }))
  const text = input.trimStart()
  const selected = categories.find(
    ({ token }) =>
      text.toLowerCase().startsWith(token.toLowerCase())
      && (!text[token.length] || /\s/.test(text[token.length]!)),
  )

  return {
    categories,
    category: selected?.key,
    token: selected?.token,
    terms: selected ? text.slice(selected.token.length).trimStart() : text,
  }
}

/**
 * Label nonliteral results without exposing the internal ranking in the UI.
 * @param rank - Match priority from the command search.
 * @returns Localized label for the spelling or keyword that matched.
 */
export function getMatchLabel(rank: number) {
  if (rank === SEARCH_RANK.correction) {
    return i18n.t('commandPalette.matchSimilar')
  }

  return i18n.t(
    rank >= SEARCH_RANK.pinyin && rank <= SEARCH_RANK.aliasPinyin
      ? 'commandPalette.matchPinyin'
      : 'commandPalette.matchKeyword',
  )
}

/**
 * Explain only prerequisites that can be inferred from the current page.
 * @param id - Shared identifier of an absent action.
 * @param context - Current page snapshot without fabricated execution targets.
 * @returns Localized guidance for a known prerequisite.
 */
function getReason(id: string, context: CommandContext) {
  if (
    [
      'clean',
      'postId',
      'markdown',
      'fx',
      'vx',
      'card',
      'text',
      'reader',
      ASSISTANT_MODES.translate,
      ASSISTANT_MODES.summary,
      'read',
      'download',
    ].includes(id)
    && !context.post
  ) {
    return i18n.t('commandPalette.needPost')
  }

  if (['pip', 'frame', 'video', 'poster', 'rate'].includes(id)) {
    return i18n.t(
      context.player ? 'commandPalette.needVideo' : 'commandPalette.needPlayer',
    )
  }

  if (['visibility', 'archive', 'note'].includes(id) && !context.profile) {
    return i18n.t('commandPalette.needProfile')
  }

  if (['history', 'pauseHistory'].includes(id)) {
    return i18n.t('commandPalette.needHistory')
  }

  if (id === 'authorHistory' && !context.hasHistory) {
    return i18n.t('commandPalette.needHistory')
  }

  if (
    id === 'note'
    || id === 'relationshipChanges'
    || (id === 'authorBookmarks' && !context.bookmarkViewer)
  ) {
    return i18n.t('commandPalette.needAccount')
  }

  if (id.startsWith('author') || id === 'openAuthor') {
    return i18n.t('commandPalette.needAuthor')
  }

  if (context.appearance?.mode === id) {
    return i18n.t('commandPalette.activeMode')
  }

  switch (id) {
    case 'text':
      return i18n.t('commandPalette.needText')
    case 'openPost':
      return i18n.t('commandPalette.needFocus')
    case 'reader':
      return i18n.t('commandPalette.needReader')
    case 'media':
    case 'download':
      return i18n.t('commandPalette.needMedia')
    case ASSISTANT_MODES.summary:
    case ASSISTANT_MODES.translate:
      return i18n.t('commandPalette.needAI')
    case 'reply':
      return i18n.t('commandPalette.needReply')
    case 'showReplies':
      return i18n.t('commandPalette.needReplies')
    case 'pauseCleanup':
      return i18n.t('commandPalette.needCleanup')
    case 'showAds':
    case 'adStatistics':
      return i18n.t('commandPalette.needAds')
    case 'markAll':
    case 'read':
    case 'revealReading':
      return i18n.t('commandPalette.needReading')
  }
}

/**
 * Keep unavailable explanations outside the executable listbox collection.
 * @param context - Current targets used to explain missing actions.
 * @param input - Search input.
 * @param category - Optional category shared with the executable results.
 * @param aliases - User-defined search names for each shared command.
 * @param excluded - Available and hidden keys, including both toggle directions.
 * @returns Matching command names and prerequisites without action handlers.
 */
export function getUnavailable(
  context: CommandContext,
  input: string,
  category: ReturnType<typeof getCategorySearch>['category'],
  aliases: Record<string, string[]>,
  excluded: Set<string>,
) {
  const query = normalizeQuery(input)

  if (!query && !category) {
    return []
  }

  const index = getCommandIndex(activeLocale.value)
  const tokens = input.trim().split(/\s+/).map(normalizeQuery)
  const rows = BINDABLE_COMMANDS.flatMap(({ id, label }) => {
    const key = getCommandKey(id)

    if (
      (!query && key !== id)
      || excluded.has(key)
      || (category && getCommandCategory(id) !== category)
    ) {
      return []
    }

    const title = i18n.t(label)
    const match = findCommandMatch(
      title,
      query,
      tokens,
      [...(aliases[key] ?? []), id, ...(COMMAND_ALIASES[id] ?? [])],
      index,
      '',
      true,
    )
    const reason = match && getReason(key, context)

    return match && reason
      ? [{ key, title, reason, rank: match.rank, hint: match.hint }]
      : []
  }).sort((a, b) => a.rank - b.rank)

  return rows.filter(
    (row, index) => rows.findIndex(other => other.key === row.key) === index,
  )
}

/**
 * Suggest available titles by longest matching query prefix and title length.
 * @param input - Unmatched text.
 * @param labels - Visible, executable titles only.
 * @returns Up to three search replacements, falling back to common actions.
 */
export function getSuggestions(input: string, labels: string[]) {
  const query = normalizeQuery(input)

  return [...new Set(labels)]
    .map(label => {
      const name = normalizeQuery(label)
      let prefix = Math.min(query.length, name.length)

      // A misspelled ending should still find titles with a leading verb.
      while (prefix && !name.includes(query.slice(0, prefix))) {
        prefix--
      }

      const overlap = [...new Set(query)].filter(char =>
        name.includes(char),
      ).length

      return {
        label,
        score: prefix * 2 + overlap + (prefix ? prefix / name.length : 0),
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(item => item.label)
}
