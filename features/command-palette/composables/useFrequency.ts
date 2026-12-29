import { browser, storage } from '#imports'

/**
 * Opt in separately from the keyboard binding. Private windows never count.
 */
const frequency = storage.defineItem<boolean>('local:commandFrequency', {
  fallback: false,
})

/**
 * Store only stable command identifiers and totals, shared by local tabs.
 */
const counts = storage.defineItem<Record<string, number>>(
  'local:commandCounts',
  { fallback: {} },
)

/**
 * Read the ranking preference and ignore stale initialization after a switch.
 * @returns Local preference, its writer and the current palette's usage snapshot.
 */
export function useFrequency() {
  const isEnabled = shallowRef<boolean>()
  const usage = shallowRef<Record<string, number>>({})
  const hasFailed = shallowRef(false)
  const isReady = shallowRef(false)

  onScopeDispose(
    frequency.watch(value => {
      isEnabled.value = value === true
    }),
  )
  frequency
    .getValue()
    .then(value => {
      isEnabled.value ??= value === true
    })
    .catch(() => {
      hasFailed.value = true
    })

  watch(isEnabled, async (value, _, onCleanup) => {
    usage.value = {}
    isReady.value = true

    if (!value || browser.extension?.inIncognitoContext) {
      return
    }

    isReady.value = false
    let isStale = false

    onCleanup(() => {
      isStale = true
    })

    try {
      const snapshot = await counts.getValue()

      if (!isStale) {
        usage.value = snapshot
      }
    } catch {
      hasFailed.value = true
    } finally {
      if (!isStale) {
        isReady.value = true
      }
    }
  })

  /**
   * Save only the preference so turning off sorting preserves prior totals.
   * @param value - Whether to count subsequent activations.
   */
  async function saveFrequency(value: boolean) {
    hasFailed.value = false

    try {
      await frequency.setValue(value)
    } catch {
      hasFailed.value = true
    }
  }

  /**
   * Keep storage failure independent of the completed operation.
   * @param id - Registered command identifier without search or page data.
   */
  async function record(id: string) {
    if (!isEnabled.value || browser.extension?.inIncognitoContext) {
      return
    }

    try {
      const current = await counts.getValue()

      if (isEnabled.value) {
        await counts.setValue({ ...current, [id]: (current[id] ?? 0) + 1 })
      }
    } catch {
      hasFailed.value = true
    }
  }

  return {
    isEnabled,
    usage,
    hasFailed,
    isReady,
    saveFrequency,
    record,
  }
}
