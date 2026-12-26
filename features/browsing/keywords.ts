import * as v from 'valibot'

/**
 * Literal comparisons available in both rule editors.
 */
export const KEYWORD_MATCH_MODES = ['contains', 'word', 'exact'] as const
/**
 * Public fields supplied by the page for a reply.
 */
export const KEYWORD_TARGETS = ['text', 'name', 'handle', 'bio'] as const

/**
 * Normalize only comparison copies, preserving emoji joiners.
 * @param value - Original keyword or public field.
 * @param spaces - Collapse runs of whitespace.
 * @param sensitive - Preserve case when requested.
 * @returns Comparable plain text.
 */
function normalize(value: string, spaces: boolean, sensitive: boolean) {
  const clean = value
    .normalize('NFKC')
    .replaceAll(/[\u{200B}\u{2060}\u{FEFF}]/gu, '')
    .trim()
  const text = spaces ? clean.replace(/\s+/gu, ' ') : clean

  return sensitive ? text : text.toLowerCase()
}

/**
 * Reject empty comparisons and bound imported rule sets before use.
 */
const RuleSchema = v.strictObject({
  keyword: v.pipe(
    v.string(),
    v.trim(),
    v.maxLength(128),
    v.check(value => Boolean(normalize(value, true, false))),
  ),
  mode: v.picklist(KEYWORD_MATCH_MODES),
  target: v.picklist(KEYWORD_TARGETS),
  caseSensitive: v.boolean(),
  enabled: v.boolean(),
})

/**
 * An editable literal rule, identified by its position in the ordered list.
 */
export type KeywordRule = v.InferOutput<typeof RuleSchema>
/**
 * Portable settings omit the master switch.
 */
export const KeywordFilterSchema = v.strictObject({
  rules: v.pipe(v.array(RuleSchema), v.maxLength(500)),
  spaces: v.boolean(),
  keepAuthor: v.boolean(),
  allow: v.pipe(
    v.array(v.pipe(v.string(), v.regex(/^\w{1,30}$/))),
    v.maxLength(500),
  ),
})
/**
 * Validated settings shared by the editor, storage and matcher.
 */
export type KeywordFilter = v.InferOutput<typeof KeywordFilterSchema>

/**
 * Empty configuration for new and existing installations.
 */
export const DEFAULT_KEYWORD_FILTER: KeywordFilter = {
  rules: [],
  spaces: true,
  keepAuthor: true,
  allow: [],
}

/**
 * Prepare enabled rules once per preference change. Segment words only on demand.
 * @param filter - Validated preferences for all detail pages.
 * @returns First matching rule in user order.
 */
export function createKeywordMatcher(filter: KeywordFilter) {
  const rules = filter.rules
    .filter(rule => rule.enabled)
    .map(rule => ({
      ...rule,
      needle: normalize(rule.keyword, filter.spaces, rule.caseSensitive),
    }))
  const segmenter = rules.some(rule => rule.mode === 'word')
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : undefined

  return (fields: Partial<Record<KeywordRule['target'], string>>) => {
    const values = new Map<string, string>()
    const words = new Map<string, Set<number>>()

    return rules.find(rule => {
      const raw = fields[rule.target]

      if (!raw) {
        return false
      }

      const key = rule.target + String(rule.caseSensitive)
      const value =
        values.get(key) ?? normalize(raw, filter.spaces, rule.caseSensitive)

      values.set(key, value)

      if (rule.mode === 'exact') {
        return value === rule.needle
      }

      if (rule.mode === 'contains') {
        return value.includes(rule.needle)
      }

      // A literal may span several words. Only the two outer boundaries
      // must align with the segmenter, including for multi-word phrases.
      let index = value.indexOf(rule.needle)

      if (index < 0) {
        return false
      }

      let boundaries = words.get(key)

      if (!boundaries) {
        boundaries = new Set([value.length])

        for (const part of segmenter!.segment(value)) {
          boundaries.add(part.index)
        }

        words.set(key, boundaries)
      }

      while (index >= 0) {
        if (
          boundaries.has(index)
          && boundaries.has(index + rule.needle.length)
        ) {
          return true
        }

        index = value.indexOf(rule.needle, index + 1)
      }

      return false
    })
  }
}
