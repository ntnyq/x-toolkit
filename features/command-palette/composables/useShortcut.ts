import { storage } from '#imports'
import { DEFAULT_SHORTCUT } from '../constants/shortcuts'
import { isShortcut } from '../utils/shortcut'

/**
 * One binding shared by settings and all open X tabs.
 */
const binding = storage.defineItem<string>('local:commandShortcut', {
  fallback: DEFAULT_SHORTCUT,
})
/**
 * Preserve the recorded binding while the palette is disabled.
 */
const enabled = storage.defineItem<boolean>('local:commandEnabled', {
  fallback: true,
})

/**
 * Observe local settings and ignore stale reads after a concurrent edit.
 * @returns Validated settings and storage actions for the recorder.
 */
export function useShortcut() {
  const shortcut = shallowRef<string>()
  const isEnabled = shallowRef<boolean>()
  const hasError = shallowRef(false)
  const isReady = computed(
    () => shortcut.value !== undefined && isEnabled.value !== undefined,
  )

  onScopeDispose(
    binding.watch(value => {
      shortcut.value = isShortcut(value) ? value : DEFAULT_SHORTCUT
    }),
  )
  onScopeDispose(
    enabled.watch(value => {
      isEnabled.value = value !== false
    }),
  )
  Promise.all([binding.getValue(), enabled.getValue()])
    .then(([value, active]) => {
      shortcut.value ??= isShortcut(value) ? value : DEFAULT_SHORTCUT
      isEnabled.value ??= active !== false
    })
    .catch(() => {
      hasError.value = true
    })

  /**
   * Persist one field and surface failures in the settings panel.
   * @param value - Master switch or recorded shortcut.
   */
  async function save(value: boolean | string) {
    hasError.value = false

    try {
      if (typeof value === 'boolean') {
        await enabled.setValue(value)
      } else if (isShortcut(value)) {
        await binding.setValue(value)
      }
    } catch {
      hasError.value = true
    }
  }

  return {
    shortcut,
    isEnabled,
    isReady,
    hasError,
    save,
  }
}
