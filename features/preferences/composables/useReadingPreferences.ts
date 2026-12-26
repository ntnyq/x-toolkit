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
  const ready = shallowRef(false)
  const failed = shallowRef(false)

  function apply(value: unknown) {
    const parsed = v.safeParse(ReadingSchema, value)

    preferences.value = parsed.success
      ? parsed.output
      : v.parse(ReadingSchema, {})
    ready.value = true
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
      if (!ready.value) {
        apply(values['reading'])
      }
    })
    .catch(() => {
      failed.value = true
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
    failed.value = false

    try {
      await browser.storage.local.set({
        reading: { ...preferences.value, [key]: value },
      })
    } catch {
      failed.value = true
    }
  }

  return {
    preferences,
    ready,
    failed,
    save,
  }
}
