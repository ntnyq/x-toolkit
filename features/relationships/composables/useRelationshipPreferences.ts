import * as v from 'valibot'
import { onUnmounted, ref, shallowRef } from 'vue'
import { browser, storage } from '#imports'

/**
 * Storage and validation for one independent settings tab.
 */
interface UseRelationshipPreferencesOptions<T> {
  /**
   * Local extension storage key.
   */
  key: 'local:unfollowPreferences' | 'local:followingSyncPreferences'
  /**
   * Fallback for missing or malformed stored values.
   */
  defaults: T
  /**
   * Enforce the same choices at read and write time.
   */
  schema: v.GenericSchema<unknown, T>
}

/**
 * Keep the last saved settings across sessions and options tabs.
 * @template T - Settings for one operation.
 * @param options - Storage key, fallback and validator.
 * @returns Validated local policy and save status.
 */
export function useRelationshipPreferences<T extends object>(
  options: UseRelationshipPreferencesOptions<T>,
) {
  const setting = storage.defineItem<T>(options.key, {
    fallback: options.defaults,
  })
  const preferences = shallowRef<T>(options.defaults)
  const isReady = ref(false)
  const isSaving = ref(false)
  const hasError = ref(false)
  const apply = (value: unknown) => {
    const result = v.safeParse(options.schema, value)

    preferences.value = result.success ? result.output : options.defaults
    isReady.value = true
  }

  if (!browser.extension?.inIncognitoContext) {
    const unsubscribe = setting.watch(apply)

    onUnmounted(() => {
      return unsubscribe()
    })
    setting
      .getValue()
      .then(value => {
        if (!isReady.value) {
          apply(value)
        }
      })
      .catch(() => {
        hasError.value = true
      })
  }

  async function save(next: T) {
    if (isSaving.value || !isReady.value) {
      return
    }

    isSaving.value = true
    hasError.value = false

    try {
      const value = v.parse(options.schema, next)

      await setting.setValue(value)
      apply(value)
    } catch {
      hasError.value = true
    } finally {
      isSaving.value = false
    }
  }

  return {
    preferences,
    isReady,
    isSaving,
    hasError,
    save,
  }
}
