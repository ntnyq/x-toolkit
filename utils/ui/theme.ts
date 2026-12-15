import * as v from 'valibot'
import { ThemeSchema } from '~/schemas/preference/theme'
import {
  DEFAULT_THEME,
  DEFAULT_THEME_COLOR,
  MAX_RGB_CHANNEL,
  THEME_PRESETS,
} from '../../constants/theme'
import { parseThemeColor } from './themeColor'

export { parseThemeColor }

/**
 * Normalizes stored palette identifiers and custom colors, defaulting to Grok.
 *
 * @param value - Untrusted extension storage value.
 * @returns A known preset identifier or validated opaque RGB color.
 */
export function normalizeTheme(value: unknown): string {
  return v.parse(ThemeSchema, value)
}

/**
 * Chooses black or white text using WCAG relative luminance for the strongest contrast.
 *
 * @param color - Opaque RGB input. Invalid values fall back to the default accent.
 * @returns A foreground color suitable for text and icons on that accent.
 */
export function getThemeForeground(color: string): string {
  const channels =
    (parseThemeColor(color) ?? DEFAULT_THEME_COLOR)
      .match(/\d+/g)
      ?.map(value => {
        const channel = Number(value) / MAX_RGB_CHANNEL

        // The sRGB transfer function is linear up to 0.04045.
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4
      }) ?? []
  // WCAG relative luminance weights the linear red, green and blue channels.
  const luminance =
    (channels[0] ?? 0) * 0.2126
    + (channels[1] ?? 0) * 0.7152
    + (channels[2] ?? 0) * 0.0722

  // Compare contrast against black (0) and white (1) with the WCAG offset of 0.05.
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05)
    ? '#000000'
    : '#ffffff'
}

/**
 * Produces private fallback variables so public --xvd-* overrides retain precedence.
 *
 * @param value - Stored preset or custom color.
 * @returns Accent CSS variables, or an empty object so Grok inherits the adaptive defaults.
 */
export function getThemeStyle(value: unknown): Record<string, string> {
  const theme = normalizeTheme(value)

  if (theme === DEFAULT_THEME) {
    return {}
  }

  const color =
    THEME_PRESETS.find(preset => preset.id === theme)?.color ?? theme

  return {
    '--xvd-theme-accent': color,
    '--xvd-theme-on-accent': getThemeForeground(color),
  }
}
