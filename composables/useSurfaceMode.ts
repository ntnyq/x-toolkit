import { createSharedComposable } from '@vueuse/core'
import { storage } from '#imports'

/**
 * Default to the page background on X and system colors on extension pages.
 */
export type SurfaceMode = 'pageMode' | 'systemMode' | 'lightMode' | 'darkMode'

/**
 * Explicit overrides apply only to the extension's own surfaces.
 */
const preference = storage.defineItem<SurfaceMode>('local:surfaceMode', {
  fallback: 'pageMode',
})

/**
 * Observe a single local preference per document, independently of accent color.
 */
export const useSurfaceMode = createSharedComposable(() => {
  const mode = shallowRef<SurfaceMode>()

  onScopeDispose(
    preference.watch(value => {
      mode.value = value
    }),
  )
  preference
    .getValue()
    .then(value => {
      mode.value ??= value
    })
    .catch(() => {
      mode.value ??= 'pageMode'
    })

  const forced = computed(() =>
    mode.value === 'lightMode'
      ? 'light'
      : mode.value === 'darkMode'
        ? 'dark'
        : undefined,
  )

  return {
    mode: readonly(mode),
    forced,
    saveMode: (value: SurfaceMode) => preference.setValue(value),
  }
})
