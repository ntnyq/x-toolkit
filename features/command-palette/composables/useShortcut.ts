import { storage } from '#imports'
import { DEFAULT_SHORTCUT } from '../constants/shortcuts'
import { COMMAND_LOCK } from '../constants/storage'
import { getCommandBindings } from '../utils/bindings'
import { isShortcut } from '../utils/shortcut'
import { writeCommand } from '../utils/write'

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
 * Only explicit assignments are stored. All commands start unbound.
 */
const assignments = storage.defineItem<Record<string, string>>(
  'local:commandBindings',
  { fallback: {} },
)

/**
 * Observe local settings and ignore stale reads after a concurrent edit.
 * @returns Validated settings and storage actions for the recorder.
 */
export function useShortcut() {
  const shortcut = shallowRef<string>()
  const isEnabled = shallowRef<boolean>()
  const stored = shallowRef<Record<string, string>>()
  const bindings = computed(() =>
    getCommandBindings(stored.value, shortcut.value ?? DEFAULT_SHORTCUT),
  )
  const hasError = shallowRef(false)
  const isReady = computed(
    () =>
      shortcut.value !== undefined
      && isEnabled.value !== undefined
      && stored.value !== undefined,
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
  onScopeDispose(
    assignments.watch(value => {
      stored.value = value ?? {}
    }),
  )
  Promise.all([binding.getValue(), enabled.getValue(), assignments.getValue()])
    .then(([value, active, keys]) => {
      shortcut.value ??= isShortcut(value) ? value : DEFAULT_SHORTCUT
      isEnabled.value ??= active !== false
      stored.value ??= keys
    })
    .catch(() => {
      hasError.value = true
    })

  /**
   * Persist one field and surface failures in the settings panel.
   * @param value - Master switch, recorded shortcut or empty string to clear.
   * @param id - Target command, omitted for the palette itself.
   */
  async function save(value: boolean | string, id?: string) {
    hasError.value = false

    try {
      if (typeof value === 'boolean') {
        await navigator.locks.request(COMMAND_LOCK, () =>
          enabled.setValue(value),
        )

        return
      }

      await writeCommand(
        id
          ? { action: 'bind', id, value, previous: bindings.value[id] ?? '' }
          : {
              action: 'trigger',
              value,
              previous: shortcut.value ?? DEFAULT_SHORTCUT,
            },
      )
    } catch {
      hasError.value = true
    }
  }

  return {
    bindings,
    shortcut,
    isEnabled,
    isReady,
    hasError,
    save,
  }
}
