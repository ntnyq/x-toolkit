/**
 * Lower ranks sort first. The pinyin variants form one contiguous range.
 */
export const SEARCH_RANK = {
  /**
   * The spelling of a hidden synonym matches.
   */
  aliasPinyin: 6,
  /**
   * Suggest a spelling correction only when ordinary matches are absent.
   */
  correction: 8,
  /**
   * The complete label matches.
   */
  exact: 0,
  /**
   * One initial matches per syllable.
   */
  initials: 4,
  /**
   * A keyword or alias matches directly.
   */
  keyword: 2,
  /**
   * Every syllable matches in full.
   */
  pinyin: 3,
  /**
   * A mix of full syllables and prefixes matches.
   */
  prefix: 5,
  /**
   * A contiguous part of the label matches.
   */
  substring: 1,
  /**
   * Separate query terms match independently.
   */
  terms: 7,
} as const
