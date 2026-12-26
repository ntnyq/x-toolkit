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
  const ready = shallowRef(false)
  const failed = shallowRef(false)
  const fields = Object.keys(preferences.value)
  const values: Record<string, unknown> = {}
  let disposed = false

  let pending: PlayerVolume | undefined

  function sync() {
    preferences.value = v.parse(
      PlayerPreferencesSchema,
      Object.fromEntries(fields.map(key => [key, values[`player.${key}`]])),
    )
    const result = v.safeParse(PlayerVolumeSchema, values['player.volume'])

    volume.value = pending ?? (result.success ? result.output : undefined)
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area !== 'local') {
      return
    }

    let dirty = false

    for (const [key, change] of Object.entries(changes)) {
      if (key.startsWith('player.')) {
        values[key] = change.newValue
        dirty = true
      }
    }

    if (dirty) {
      sync()
    }
  }

  browser.storage.onChanged.addListener(changed)
  browser.storage.local
    .get([...fields.map(key => `player.${key}`), 'player.volume'])
    .then(snapshot => {
      if (disposed) {
        return
      }

      // Events delivered during the read supersede the initial snapshot.
      Object.assign(values, { ...snapshot, ...values })
      sync()
      ready.value = true
    })
    .catch(() => {
      failed.value = true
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
    failed.value = false

    try {
      await browser.storage.local.set({ [`player.${key}`]: value })
    } catch {
      failed.value = true
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined

  /**
   * Make a gesture available to other preloaded videos before persisting it.
   * @param value - Volume and mute state after the gesture.
   */
  function remember(value: PlayerVolume) {
    pending = value
    volume.value = value
    clearTimeout(timer)
    // Coalesce slider events for 150 ms while keeping the latest value available locally.
    timer = setTimeout(() => {
      pending = undefined
      save('volume', value)
    }, 150)
  }

  onScopeDispose(() => {
    disposed = true
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    )
    clearTimeout(timer)

    if (pending) {
      save('volume', pending)
    }
  })

  return {
    preferences,
    volume,
    ready,
    failed,
    save,
    remember,
  }
}
