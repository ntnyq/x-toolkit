import { createSharedComposable } from '@vueuse/core'
import { storage } from '#imports'
import { SURFACE_MODES } from '~/constants/theme'
import type { SurfaceMode } from '~/constants/theme'

/**
 * Explicit overrides apply only to the extension's own surfaces.
 */
const preference = storage.defineItem<SurfaceMode>('local:surfaceMode', {
  fallback: SURFACE_MODES.pageMode,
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
      mode.value ??= SURFACE_MODES.pageMode
    })

  const forced = computed(() =>
    mode.value === SURFACE_MODES.lightMode
      ? 'light'
      : mode.value === SURFACE_MODES.darkMode
        ? 'dark'
        : undefined,
  )

  return {
    mode: readonly(mode),
    forced,
    saveMode: (value: SurfaceMode) => preference.setValue(value),
  }
})
