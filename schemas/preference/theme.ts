import * as v from 'valibot'
import { DEFAULT_THEME, THEME_PRESETS } from '~/constants/theme'
import { parseThemeColor } from '~/utils/ui/themeColor'

/**
 * Stored themes resolve to a preset ID or a canonical opaque RGB color.
 * Invalid choices restore the adaptive default.
 * @default DEFAULT_THEME
 */
export const ThemeSchema = v.fallback(
  v.union([
    v.picklist(THEME_PRESETS.map(preset => preset.id)),
    v.pipe(
      v.string(),
      v.transform(color => parseThemeColor(color)),
      v.string(),
    ),
  ]),
  DEFAULT_THEME,
)
