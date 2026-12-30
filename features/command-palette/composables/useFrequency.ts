import { browser } from '#imports'
import { COMMAND_LOCK, USAGE_KEYS } from '../constants/storage'
import { getCommandCounts, getRecentCommands } from '../utils/frequency'
import { writeCommand } from '../utils/write'
import type { CommandScope } from '../types'

/**
 * Keep optional recent commands separate from usage-based sorting.
 * @returns Live local preferences, management actions and recording for successful commands.
 */
export function useFrequency() {
  const isPrivate = !!browser.extension?.inIncognitoContext
  const isEnabled = shallowRef(false)
  const isRecentEnabled = shallowRef(false)
  const counts = shallowRef<Record<string, number>>({})
  const recent = shallowRef<string[]>([])
  const usage = computed(() => (isEnabled.value ? counts.value : {}))
  const recentIds = computed(() => (isRecentEnabled.value ? recent.value : []))
  const hasFailed = shallowRef(false)
  const isReady = shallowRef(isPrivate)
  let revision = 0

  /**
   * Ignore older reads that finish after a newer storage change.
   */
  async function refresh() {
    const current = ++revision

    try {
      const values = await browser.storage.local.get(USAGE_KEYS)

      if (current !== revision) {
        return
      }

      isEnabled.value = values['commandFrequency'] === true
      isRecentEnabled.value = values['commandRecentEnabled'] === true
      counts.value = getCommandCounts(values['commandCounts'])
      recent.value = getRecentCommands(values['recentCommands'])
      hasFailed.value = false
    } catch {
      hasFailed.value = true
    } finally {
      if (current === revision) {
        isReady.value = true
      }
    }
  }

  /**
   * Synchronize the settings page and preloaded shortcut runners.
   * @param changes - Local storage updates from any tab.
   */
  function handleChange(changes: Record<string, unknown>) {
    if (USAGE_KEYS.some(key => key in changes)) {
      refresh()
    }
  }

  if (!isPrivate) {
    browser.storage.local.onChanged.addListener(handleChange)
    onScopeDispose(() =>
      browser.storage.local.onChanged.removeListener(handleChange),
    )
    refresh()
  }

  /**
   * Write only the requested preference or confirmed reset.
   * @param patch - Fields owned by the usage controls.
   */
  async function save(patch: Record<string, unknown>) {
    if (isPrivate) {
      return
    }

    try {
      await navigator.locks.request(COMMAND_LOCK, () =>
        browser.storage.local.set(patch),
      )
      await refresh()
    } catch {
      hasFailed.value = true
    }
  }

  /**
   * Recheck both opt-ins before writing, including after palette unmount.
   * @param id - Successfully executed command.
   * @param scope - Fixed context captured before the action changed page state.
   */
  async function record(id: string, scope: CommandScope) {
    if (
      isPrivate
      || (isReady.value && !isEnabled.value && !isRecentEnabled.value)
    ) {
      return
    }

    try {
      await writeCommand({ action: 'record', id, scope })
    } catch {
      hasFailed.value = true
    }
  }

  return {
    isEnabled,
    isRecentEnabled,
    isPrivate,
    counts,
    recent,
    recentIds,
    usage,
    hasFailed,
    isReady,
    save,
    record,
  }
}
