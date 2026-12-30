import { browser } from '#imports'
import { COMMAND_LOCK } from '../constants/storage'
import { getCommandAliases } from '../utils/aliases'
import { getCommandIds, getPinHistory, movePin } from '../utils/pins'
import { writeCommand } from '../utils/write'

/**
 * Read pin order, visibility and user-defined search names together.
 */
const COMMAND_KEYS = [
  'pinnedCommands',
  'commandPinHistory',
  'hiddenCommands',
  'commandAliases',
]

/**
 * Resolve a complete local snapshot before choosing the first palette row.
 * @returns Ordered pins, original chronology, visibility and local aliases.
 */
async function readCommands() {
  const values = await browser.storage.local.get(COMMAND_KEYS)
  const pins = getCommandIds(values['pinnedCommands'])

  return {
    pins,
    aliases: getCommandAliases(values['commandAliases']),
    history: getPinHistory(pins, values['commandPinHistory']),
    hidden: getCommandIds(values['hiddenCommands']),
  }
}

/**
 * Synchronize command preferences between settings and open X tabs.
 * @returns Saved choices and actions that merge edits with current storage.
 */
export function usePinnedCommands() {
  const state = shallowRef<Awaited<ReturnType<typeof readCommands>>>()
  const pinnedIds = computed(() => state.value?.pins)
  const aliases = computed(() => state.value?.aliases ?? {})
  const hiddenIds = computed(() => state.value?.hidden ?? [])
  const canReset = computed(() =>
    state.value?.pins.some((id, index) => state.value?.history[index] !== id),
  )
  const isSaving = shallowRef(false)
  const hasPinError = shallowRef(false)
  let revision = 0

  /**
   * Ignore stale reads after a newer storage notification.
   */
  async function refresh() {
    const current = ++revision

    try {
      const snapshot = await readCommands()

      if (current === revision) {
        state.value = snapshot
        hasPinError.value = false
      }
    } catch {
      if (current === revision) {
        state.value ??= { pins: [], history: [], hidden: [], aliases: {} }
        hasPinError.value = true
      }
    }
  }

  /**
   * Ignore unrelated writes such as frequency and download updates.
   * @param changes - Changes in the local storage area.
   */
  function handleChange(changes: Record<string, unknown>) {
    if (COMMAND_KEYS.some(key => key in changes)) {
      refresh()
    }
  }

  browser.storage.local.onChanged.addListener(handleChange)
  onScopeDispose(() =>
    browser.storage.local.onChanged.removeListener(handleChange),
  )
  refresh()

  /**
   * Save only affected keys, keeping the order and its reset baseline atomic.
   * @param update - Send a targeted edit or serialize an options-only order change.
   * @returns Whether the update and subsequent refresh succeeded.
   */
  async function save(update: () => Promise<void>) {
    if (!state.value || isSaving.value) {
      return
    }

    isSaving.value = true

    try {
      await update()
      await refresh()

      return !hasPinError.value
    } catch {
      hasPinError.value = true
    } finally {
      isSaving.value = false
    }
  }

  /**
   * Change only this command's aliases in the latest local snapshot.
   * @param id - Shared command identifier.
   * @param names - Validated names or an empty list to delete the entry.
   * @returns Whether the saved snapshot was reloaded successfully.
   */
  function saveAliases(id: string, names: string[]) {
    return save(() => writeCommand({ action: 'alias', id, names }))
  }

  /**
   * Set the requested state even when another tab changed the same row.
   * @param id - Shared command identifier.
   */
  function togglePin(id: string) {
    const shouldPin = !pinnedIds.value?.includes(id)

    return save(() => writeCommand({ action: 'pin', id, value: shouldPin }))
  }

  /**
   * Preserve bindings and pin order when hiding a command.
   * @param id - Shared command identifier.
   */
  function toggleHidden(id: string) {
    const shouldHide = !hiddenIds.value.includes(id)

    return save(() => writeCommand({ action: 'hide', id, value: shouldHide }))
  }

  /**
   * Reorder the latest pins under the same extension lock as background writes.
   * @param id - Pin being moved.
   * @param target - Destination row.
   */
  function reorder(id: string, target: string) {
    return save(() =>
      navigator.locks.request(COMMAND_LOCK, async () => {
        const { pins, history } = await readCommands()

        await browser.storage.local.set({
          pinnedCommands: movePin(pins, id, target),
          commandPinHistory: history,
        })
      }),
    )
  }

  /**
   * Restore newest-first order without discarding pins added in another tab.
   */
  function resetOrder() {
    return save(() =>
      navigator.locks.request(COMMAND_LOCK, async () => {
        const { history } = await readCommands()

        await browser.storage.local.set({ pinnedCommands: history })
      }),
    )
  }

  return {
    aliases,
    saveAliases,
    pinnedIds,
    hiddenIds,
    canReset,
    isSaving,
    hasPinError,
    togglePin,
    toggleHidden,
    reorder,
    resetOrder,
  }
}
