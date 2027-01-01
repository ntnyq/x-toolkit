import { computed, watch } from 'vue'
import { i18n } from '#i18n'
import { THEMES } from '../constants'
import type { Settings } from '../types'

/**
 * Apply a preset synchronously so preview and export share the same appearance.
 * @param options - Reactive card settings shared with preview layout.
 * @returns Swatches, current preset and controls for reverting its overrides.
 */
export function useCardTheme(options: Settings) {
  /**
   * Thumbnail colors independent of the surrounding extension theme.
   */
  const swatches = computed(() =>
    THEMES.map(({ name, colors, paper, dark }) => ({
      name: i18n.t(`postCard.${name}`),
      background:
        colors.length > 1
          ? `linear-gradient(130deg,${colors.join(',')})`
          : colors[0]
            || 'repeating-conic-gradient(#ddd 0 25%,white 0 50%) 0/12px 12px',
      paper,
      ink: dark ? '#b9c7e3' : '#54627a',
    })),
  )
  /**
   * Active theme before manual adjustments.
   */
  const preset = computed(() => THEMES[Number(options.theme)]!)
  /**
   * Gradient presets include shadows by default.
   */
  const hasShadow = computed(() => preset.value.colors.length > 1)
  /**
   * Only preset-owned fields affect the reset indicator.
   */
  const isAdjusted = computed(
    () =>
      options.radius !== preset.value.radius
      || options.dark !== preset.value.dark
      || options.shadow !== hasShadow.value,
  )

  /**
   * Restore only fields owned by the current preset.
   */
  function restoreStyle() {
    options.radius = preset.value.radius
    options.dark = preset.value.dark
    options.shadow = hasShadow.value
  }

  watch(
    preset,
    () => {
      return restoreStyle()
    },
    { flush: 'sync' },
  )

  return {
    swatches,
    preset,
    isAdjusted,
    restoreStyle,
  }
}
