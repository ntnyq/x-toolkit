import * as v from 'valibot'
import { FILENAME_TOKEN_NAMES } from '~/features/preferences/constants/filename'
import { validateFilenameTemplate } from '~/features/preferences/utils/filename'

/**
 * Optional labels supply their own separators when the field exists.
 */
export const DEFAULT_VIDEO_TITLE_TEMPLATE =
  '{series}{seasonLabel}{episodeLabel}{partLabel}'

/**
 * Title fields available alongside the standard attribution fields.
 */
export const TITLE_TOKENS = [
  'series',
  'season',
  'episode',
  'episodeEnd',
  'episodeRange',
  'part',
  'episodeTitle',
  'seasonLabel',
  'episodeLabel',
  'partLabel',
  'episodeTitleLabel',
] as const

/**
 * Restrict title-specific placeholders to the separate template editor.
 */
const tokens = new Set<string>([...TITLE_TOKENS, ...FILENAME_TOKEN_NAMES])

/**
 * Check path safety and require a series to distinguish different shows.
 * @param template - Draft or stored title pattern.
 * @returns First validation error key, or an empty string.
 */
export function validateVideoTitleTemplate(template: string) {
  return (
    validateFilenameTemplate(template, tokens)
    || (template.includes('{series}') ? '' : 'videoTitle.missingSeries')
  )
}

/**
 * Fractional model scores corresponding to the percentage controls.
 */
const score = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
/**
 * Optional bounds on episode numbers and title lengths.
 */
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1))
/**
 * Exact series names with blank lines removed.
 */
const names = v.pipe(
  v.array(v.pipe(v.string(), v.trim())),
  v.transform(items => items.filter(Boolean)),
)

/**
 * Validate drafts before saving. Missing fields use the initial policy.
 */
export const VideoTitlePreferencesSchema = v.pipe(
  v.object({
    enabled: v.optional(v.boolean(), false),
    filenameTemplate: v.optional(
      v.pipe(
        v.string(),
        v.trim(),
        v.check(value => !validateVideoTitleTemplate(value)),
      ),
      DEFAULT_VIDEO_TITLE_TEMPLATE,
    ),
    episodePadding: v.optional(v.picklist([0, 2, 3, 4]), 3),
    minConfidence: v.optional(score, 0.8),
    minConfidenceGap: v.optional(score, 0),
    requireEpisode: v.optional(v.boolean(), true),
    requireSeason: v.optional(v.boolean(), false),
    allowEpisodeRange: v.optional(v.boolean(), true),
    allowPart: v.optional(v.boolean(), true),
    allowMultipleMedia: v.optional(v.boolean(), false),
    minEpisode: v.optional(positive),
    maxEpisode: v.optional(positive),
    minSeriesLength: v.optional(positive),
    maxSeriesLength: v.optional(positive, 60),
    includeSeries: v.optional(names, () => []),
    excludeSeries: v.optional(names, () => []),
  }),
  v.check(
    value =>
      (!value.minEpisode
        || !value.maxEpisode
        || value.minEpisode <= value.maxEpisode)
      && (!value.minSeriesLength
        || value.minSeriesLength <= value.maxSeriesLength),
  ),
)

/**
 * Normalized settings stored separately from ordinary download preferences.
 */
export type VideoTitlePreferences = v.InferOutput<
  typeof VideoTitlePreferencesSchema
>

/**
 * Disable recognition on corrupt storage so regular downloads remain available.
 * @param input - Untrusted storage value.
 * @returns Valid settings or a fresh default policy.
 */
export function normalizeVideoTitlePreferences(input: unknown = {}) {
  const result = v.safeParse(VideoTitlePreferencesSchema, input)

  return result.success
    ? result.output
    : v.parse(VideoTitlePreferencesSchema, {})
}
