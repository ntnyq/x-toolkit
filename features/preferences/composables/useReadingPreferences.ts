import * as v from 'valibot'
import { onScopeDispose, shallowRef } from 'vue'
import { browser } from '#imports'
import { ReadingSchema } from '~/features/browsing'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { stopExtensionListener } from '~/utils/extension/context'

/**
 * Keep reading rules synchronized without requiring browsing history.
 * @returns Validated preferences and the settings writer.
 */
export function useReadingPreferences() {
  const preferences = shallowRef(v.parse(ReadingSchema, {}))
  const isReady = shallowRef(false)
  const hasError = shallowRef(false)

  function apply(value: unknown) {
    const parsed = v.safeParse(ReadingSchema, value)

    preferences.value = parsed.success
      ? parsed.output
      : v.parse(ReadingSchema, {})
    isReady.value = true
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area === 'local' && changes['reading']) {
      apply(changes['reading'].newValue)
    }
  }

  browser.storage.onChanged.addListener(changed)
  browser.storage.local
    .get('reading')
    .then(values => {
      if (!isReady.value) {
        apply(values['reading'])
      }
    })
    .catch(() => {
      hasError.value = true
    })
  onScopeDispose(() =>
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    ),
  )

  /**
   * Send only the edited preference so a delayed storage notification cannot
   * cause a stale copy of the full reading configuration to be written back.
   *
   * @template K - Reading preference selected by the editor.
   * @param key - Top-level setting or group of related settings.
   * @param value - New value for that field.
   */
  async function save<K extends keyof typeof preferences.value>(
    key: K,
    value: (typeof preferences.value)[K],
  ) {
    hasError.value = false

    try {
      const saved: unknown = await browser.runtime.sendMessage({
        type: PREFERENCE_MESSAGES.saveReading,
        key,
        previous: preferences.value[key],
        value,
      })

      hasError.value = saved !== true
    } catch {
      hasError.value = true
    }
  }

  return {
    preferences,
    isReady,
    hasError,
    save,
  }
}
