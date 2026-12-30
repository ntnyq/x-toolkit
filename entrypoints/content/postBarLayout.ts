import { POST_BAR_DISPLAYS } from '~/constants/display'
import type { PostBarPreferences } from '~/features/preferences'

/**
 * Measured widths in CSS pixels for one indivisible action and its optional arrow.
 */
interface ActionWidth {
  /**
   * Minimum space for all icon targets in this action.
   */
  icons: number
  /**
   * Space occupied with the localized label visible.
   */
  labels: number
}

/**
 * Keep actions in priority order, reserving the brand and menu outside this budget.
 * Automatic mode drops labels from the end before overflowing whole groups.
 *
 * @param widths - Available actions in the user's preferred order.
 * @param available - Space remaining between the brand and menu in CSS pixels.
 * @param display - Preferred treatment of labels.
 * @returns Lengths of the visible and labelled prefixes.
 */
export function resolvePostBarLayout(
  widths: ActionWidth[],
  available: number,
  display: PostBarPreferences['display'],
) {
  let visible = 0
  let labelled = 0

  for (const width of widths) {
    const needed =
      display === POST_BAR_DISPLAYS.labels ? width.labels : width.icons

    if (needed > available) {
      break
    }

    available -= needed
    visible++
  }

  if (display === POST_BAR_DISPLAYS.labels) {
    labelled = visible
  } else if (display === POST_BAR_DISPLAYS.auto) {
    for (const width of widths.slice(0, visible)) {
      const extra = width.labels - width.icons

      if (extra > available) {
        break
      }

      available -= extra
      labelled++
    }
  }

  return {
    visible,
    labelled,
  }
}
