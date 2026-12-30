import {
  createSharedComposable,
  useMutationObserver,
  usePreferredDark,
} from '@vueuse/core'
import { useSurfaceMode } from '~/composables/useSurfaceMode'
import {
  PAGE_DIM_BRIGHTNESS_THRESHOLD,
  PAGE_LIGHT_BRIGHTNESS_THRESHOLD,
  SURFACE_MODES,
} from '~/constants/theme'

/**
 * Follow X's visible background unless an extension color mode overrides it.
 */
export const usePageTheme = createSharedComposable(() => {
  const prefersDark = usePreferredDark()
  const pageTheme = shallowRef('light')

  /**
   * Resolves light, dim, or black surfaces from the page's computed background.
   */
  function update() {
    const background = [document.body, document.documentElement]
      .map(element => getComputedStyle(element).backgroundColor)
      .find(color => color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent')
    const channels = background
      ?.match(/[\d.]+/g)
      ?.slice(0, 3)
      .map(Number)

    if (!channels || channels.length !== 3) {
      pageTheme.value = prefersDark.value ? 'dark' : 'light'

      return
    }

    const brightness = Math.max(...channels)

    pageTheme.value =
      brightness > PAGE_LIGHT_BRIGHTNESS_THRESHOLD
        ? 'light'
        : brightness > PAGE_DIM_BRIGHTNESS_THRESHOLD
          ? 'dim'
          : 'dark'
  }

  useMutationObserver(
    [document.body, document.documentElement],
    () => {
      update()
    },
    {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme'],
    },
  )
  watch(
    prefersDark,
    () => {
      update()
    },
    { immediate: true },
  )

  const { mode, forced } = useSurfaceMode()

  return computed(
    () =>
      forced.value
      ?? (mode.value === SURFACE_MODES.systemMode
        ? prefersDark.value
          ? 'dark'
          : 'light'
        : pageTheme.value),
  )
})
