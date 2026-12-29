import * as v from 'valibot'
import { onScopeDispose, shallowRef } from 'vue'
import { browser } from '#imports'
import {
  PlayerPreferencesSchema,
  PlayerVolumeSchema,
} from '~/schemas/preference/player'
import { stopExtensionListener } from '~/utils/extension/context'
import type {
  PlayerPreferences,
  PlayerVolume,
} from '~/schemas/preference/player'

/**
 * One local key per setting prevents concurrent edits from replacing unrelated fields.
 * @returns Live settings, last user volume and scoped storage operations.
 */
export function usePlayerPreferences() {
  const preferences = shallowRef(v.parse(PlayerPreferencesSchema, {}))
  const volume = shallowRef<PlayerVolume>()
  const isReady = shallowRef(false)
  const hasError = shallowRef(false)
  const fields = Object.keys(preferences.value)
  const values: Record<string, unknown> = {}
  let isDisposed = false

  let pendingVolume: PlayerVolume | undefined

  function sync() {
    preferences.value = v.parse(
      PlayerPreferencesSchema,
      Object.fromEntries(fields.map(key => [key, values[`player.${key}`]])),
    )
    const result = v.safeParse(PlayerVolumeSchema, values['player.volume'])

    volume.value = pendingVolume ?? (result.success ? result.output : undefined)
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area !== 'local') {
      return
    }

    let isDirty = false

    for (const [key, change] of Object.entries(changes)) {
      if (key.startsWith('player.')) {
        values[key] = change.newValue
        isDirty = true
      }
    }

    if (isDirty) {
      sync()
    }
  }

  browser.storage.onChanged.addListener(changed)
  browser.storage.local
    .get([...fields.map(key => `player.${key}`), 'player.volume'])
    .then(snapshot => {
      if (isDisposed) {
        return
      }

      // Events delivered during the read supersede the initial snapshot.
      Object.assign(values, { ...snapshot, ...values })
      sync()
      isReady.value = true
    })
    .catch(() => {
      hasError.value = true
    })

  /**
   * Save a single validated value without changing the applied state on failure.
   * @param key - Preference or remembered volume key.
   * @param value - Corresponding field value.
   */
  async function save<K extends keyof PlayerPreferences | 'volume'>(
    key: K,
    value: (PlayerPreferences & { volume: PlayerVolume })[K],
  ) {
    hasError.value = false

    try {
      await browser.storage.local.set({ [`player.${key}`]: value })
    } catch {
      hasError.value = true
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined

  /**
   * Make a gesture available to other preloaded videos before persisting it.
   * @param value - Volume and mute state after the gesture.
   */
  function remember(value: PlayerVolume) {
    pendingVolume = value
    volume.value = value
    clearTimeout(timer)
    // Coalesce slider events for 150 ms while keeping the latest value available locally.
    timer = setTimeout(() => {
      pendingVolume = undefined
      save('volume', value)
    }, 150)
  }

  onScopeDispose(() => {
    isDisposed = true
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    )
    clearTimeout(timer)

    if (pendingVolume) {
      save('volume', pendingVolume)
    }
  })

  return {
    preferences,
    volume,
    isReady,
    hasError,
    save,
    remember,
  }
}
