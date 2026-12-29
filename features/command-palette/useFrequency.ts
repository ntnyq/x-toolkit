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
  const enabled = shallowRef<boolean>()
  const usage = shallowRef<Record<string, number>>({})
  const failed = shallowRef(false)
  const ready = shallowRef(false)

  onScopeDispose(
    frequency.watch(value => {
      enabled.value = value === true
    }),
  )
  frequency
    .getValue()
    .then(value => {
      enabled.value ??= value === true
    })
    .catch(() => {
      failed.value = true
    })

  watch(enabled, async (value, _, onCleanup) => {
    usage.value = {}
    ready.value = true

    if (!value || browser.extension?.inIncognitoContext) {
      return
    }

    ready.value = false
    let stale = false

    onCleanup(() => {
      stale = true
    })

    try {
      const snapshot = await counts.getValue()

      if (!stale) {
        usage.value = snapshot
      }
    } catch {
      failed.value = true
    } finally {
      if (!stale) {
        ready.value = true
      }
    }
  })

  /**
   * Save only the preference so turning off sorting preserves prior totals.
   * @param value - Whether to count subsequent activations.
   */
  async function saveFrequency(value: boolean) {
    failed.value = false

    try {
      await frequency.setValue(value)
    } catch {
      failed.value = true
    }
  }

  /**
   * Keep storage failure independent of the completed operation.
   * @param id - Registered command identifier without search or page data.
   */
  async function record(id: string) {
    if (!enabled.value || browser.extension?.inIncognitoContext) {
      return
    }

    try {
      const current = await counts.getValue()

      if (enabled.value) {
        await counts.setValue({ ...current, [id]: (current[id] ?? 0) + 1 })
      }
    } catch {
      failed.value = true
    }
  }

  return {
    enabled,
    usage,
    failed,
    ready,
    saveFrequency,
    record,
  }
}
