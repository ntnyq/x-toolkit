import { computed, shallowRef } from 'vue'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { getCommandPalette } from '../utils/commands'
import { useFrequency } from './useFrequency'
import { usePinnedCommands } from './usePinnedCommands'
import type { CommandContext } from '../types'

/**
 * Resolve displayed and freshly revalidated commands with identical search preferences.
 * @param getContext - Current page snapshot including download actions.
 * @returns Search results and the preference actions used by the palette.
 */
export function usePaletteSearch(getContext: () => CommandContext) {
  /**
   * Visibility of support links outside the About card.
   */
  const { showSponsorLinks } = useSponsorLinks()

  /**
   * Load optional group ranking before highlighting the first command.
   */
  const { usage, recentIds, record, isReady, hasFailed } = useFrequency()
  /**
   * Pins remain available with frequency sorting turned off.
   */
  const {
    pinnedIds,
    hiddenIds,
    aliases,
    saveAliases,
    isSaving,
    hasPinError,
    togglePin,
    toggleHidden,
  } = usePinnedCommands()
  /**
   * Discard the search text with the dialog instance.
   */
  const query = shallowRef('')
  /**
   * Show the complete catalog for the current page after an empty search.
   */
  const isBrowsing = shallowRef(false)
  /**
   * Exclude support from search, pins and recent actions without changing saved commands.
   */
  const excludedIds = computed(() =>
    showSponsorLinks.value
      ? hiddenIds.value
      : [...hiddenIds.value, 'settings-support'],
  )

  /**
   * Reapply the current query before dispatching a command.
   * @param context - Page state captured at render or activation time.
   * @returns Commands allowed in this snapshot.
   */
  function resolvePalette(context: CommandContext) {
    return getCommandPalette(
      context,
      query.value,
      usage.value,
      pinnedIds.value,
      excludedIds.value,
      recentIds.value,
      isBrowsing.value,
      aliases.value,
    )
  }

  const palette = computed(() => resolvePalette(getContext()))
  /**
   * Explain a shared prerequisite only once, in order of the best matching title.
   */
  const unavailableGroups = computed(() => {
    const groups = new Map<string, typeof palette.value.unavailable>()

    for (const item of palette.value.unavailable) {
      const items = groups.get(item.reason)

      if (items) {
        items.push(item)
      } else {
        groups.set(item.reason, [item])
      }
    }

    return [...groups]
  })

  return {
    query,
    isBrowsing,
    palette,
    resolvePalette,
    unavailableGroups,
    record,
    isReady,
    hasFailed,
    pinnedIds,
    hiddenIds,
    aliases,
    saveAliases,
    isSaving,
    hasPinError,
    togglePin,
    toggleHidden,
  }
}
