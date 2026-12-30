import * as v from 'valibot'
import { RESUME_MODES, RESUME_OPTIONS } from '~/constants/display'

/**
 * Ordered steps shared by the settings, the panel and keyboard controls.
 */
export const PLAYER_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const

/**
 * Missing or corrupt fields fall back independently on upgrade.
 */
export const PlayerPreferencesSchema = v.object({
  enabled: v.fallback(v.boolean(), false),
  resume: v.fallback(v.picklist(RESUME_OPTIONS), RESUME_MODES.off),
  rememberVolume: v.fallback(v.boolean(), true),
  defaultRate: v.fallback(v.picklist(PLAYER_RATES), 1),
  loopVideo: v.fallback(v.boolean(), false),
  pauseOffscreen: v.fallback(v.boolean(), true),
  showToolsButton: v.fallback(v.boolean(), true),
  keyboardShortcuts: v.fallback(v.boolean(), true),
})

/**
 * Only an explicit adjustment creates a saved volume pair.
 */
export const PlayerVolumeSchema = v.object({
  volume: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
  muted: v.boolean(),
})

/**
 * Validated defaults for newly discovered media.
 */
export type PlayerPreferences = v.InferOutput<typeof PlayerPreferencesSchema>

/**
 * Muting preserves the underlying gain.
 */
export type PlayerVolume = v.InferOutput<typeof PlayerVolumeSchema>
