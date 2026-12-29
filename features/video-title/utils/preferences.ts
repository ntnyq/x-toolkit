import { storage } from '#imports'
import { normalizeVideoTitlePreferences } from '~/schemas/preference/videoTitle'
import type { VideoTitlePreferences } from '~/schemas/preference/videoTitle'

/**
 * Local opt-in and filters, independent of the regular filename template.
 */
export const videoTitleSetting = storage.defineItem<VideoTitlePreferences>(
  'local:videoTitlePreferences',
  { fallback: normalizeVideoTitlePreferences() },
)

/**
 * Load the current policy once per batch or options view.
 * @returns Validated title preferences.
 */
export async function readVideoTitlePreferences() {
  return normalizeVideoTitlePreferences(await videoTitleSetting.getValue())
}
