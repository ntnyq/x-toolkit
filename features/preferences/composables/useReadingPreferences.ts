import * as v from 'valibot'
import { onScopeDispose, shallowRef } from 'vue'
import { browser } from '#imports'
import { ReadingSchema } from '~/features/browsing/model'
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

  async function save<K extends keyof typeof preferences.value>(
    key: K,
    value: (typeof preferences.value)[K],
  ) {
    hasError.value = false

    try {
      await browser.storage.local.set({
        reading: { ...preferences.value, [key]: value },
      })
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
