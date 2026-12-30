import { SEARCH_RANK } from '../constants/search'

/**
 * Generated at build time from the same translations used for display.
 */
const indexes = import.meta.glob<Record<string, string[]>>(
  '../../../locales/zh_*.yaml',
  { eager: true, import: 'default', query: '?command-pinyin' },
)

/**
 * Share the same build-time syllables between settings and the palette.
 * @param locale - Active interface language.
 * @returns A pinyin index for Chinese interfaces.
 */
export function getCommandIndex(locale: string) {
  return indexes[`../../../locales/${locale.replace('-', '_')}.yaml`]
}

/**
 * Fold full-width Latin input and ignore spaces without changing label offsets.
 * @param text - Command name, alias or user input.
 * @returns Normalized search text.
 */
export function normalizeQuery(text: string) {
  return text
    .replaceAll(/[\u{FF10}-\u{FF19}\u{FF21}-\u{FF3A}]/giu, char =>
      char.normalize('NFKC'),
    )
    .toLowerCase()
    .replaceAll(/\s/g, '')
}

/**
 * Rank a command within its own group and locate the matching label fragment.
 * @param label - Visible text in the active language.
 * @param query - Normalized input.
 * @param keywords - Additional search terms, including English aliases.
 * @param syllables - One syllable per character for Chinese labels.
 * @returns Match rank and character range, or undefined for a hidden command.
 */
export function findMatch(
  label: string,
  query: string,
  keywords: string[],
  syllables?: string[],
) {
  const name = normalizeQuery(label)
  const offset = name.indexOf(query)

  if (offset !== -1) {
    const chars = Array.from(label.matchAll(/\S/g), match => match.index)

    return {
      rank: name === query ? SEARCH_RANK.exact : SEARCH_RANK.substring,
      start: chars[offset] ?? 0,
      end: query ? (chars[offset + query.length - 1] ?? 0) + 1 : 0,
    }
  }

  const keyword =
    keywords.find(value => normalizeQuery(value) === query)
    ?? keywords.find(value => normalizeQuery(value).includes(query))

  if (keyword) {
    return {
      rank: SEARCH_RANK.keyword,
      keyword,
      start: 0,
      end: 0,
    }
  }

  if (!syllables || !/^[a-z\d\p{Script=Han}]+$/u.test(query)) {
    return
  }

  // Try full syllables and initials before mixed prefixes. Each offset is
  // visited once per character even when several prefixes share a spelling.
  for (const rank of [
    SEARCH_RANK.pinyin,
    SEARCH_RANK.initials,
    SEARCH_RANK.prefix,
  ]) {
    for (let start = 0; start < syllables.length; start++) {
      let offsets = new Set([0])

      for (let i = start; i < syllables.length && offsets.size; i++) {
        const word = syllables[i]!.toLowerCase()

        // Keep original offsets across spaces in labels such as "AI 总结对话".
        if (!word.trim()) {
          if (i === start) {
            break
          }

          continue
        }

        const next = new Set<number>()

        for (const offset of offsets) {
          // A typed Han character consumes the same position as its syllable.
          if (query[offset] === label[i] && /\p{Script=Han}/u.test(label[i]!)) {
            if (offset + 1 === query.length) {
              return {
                rank,
                start,
                end: i + 1,
              }
            }

            next.add(offset + 1)
          }

          for (
            let n = rank === SEARCH_RANK.pinyin ? word.length : 1;
            n <= (rank === SEARCH_RANK.initials ? 1 : word.length);
            n++
          ) {
            if (query.startsWith(word.slice(0, n), offset)) {
              if (offset + n === query.length) {
                return {
                  rank,
                  start,
                  end: i + 1,
                }
              }

              next.add(offset + n)
            }
          }
        }

        offsets = next
      }
    }
  }
}

/**
 * Check for a single insertion, omission, substitution or adjacent transposition.
 * @param a - Lowercase Latin query.
 * @param b - Candidate word or contiguous pinyin syllables.
 * @returns Whether one edit connects the two spellings.
 */
function isOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || a === b) {
    return false
  }

  let i = 0

  while (a[i] === b[i]) {
    i++
  }

  if (a.length !== b.length) {
    return (
      a.slice(i + Number(a.length > b.length))
      === b.slice(i + Number(b.length > a.length))
    )
  }

  return (
    a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1]
      && a[i + 1] === b[i]
      && a.slice(i + 2) === b.slice(i + 2))
  )
}

/**
 * Compare whole words and syllable boundaries to avoid arbitrary substring corrections.
 * @param query - Normalized spelling.
 * @param names - Visible name and searchable aliases.
 * @param index - Localized syllables indexed by name.
 * @returns Corrected spelling for display, if any.
 */
function findCorrection(
  query: string,
  names: string[],
  index?: Record<string, string[]>,
) {
  // Short abbreviations and account handles must retain exact matching.
  if (!/^[a-z]{4,48}$/.test(query)) {
    return
  }

  for (const name of names) {
    if (name.includes('@')) {
      continue
    }

    const words = name.toLowerCase().match(/[a-z]+/g) ?? []

    for (const word of [...words, words.join('')]) {
      if (word.length >= 4 && isOneEdit(query, word)) {
        return word
      }
    }

    const parts = index && Object.hasOwn(index, name) ? index[name] : undefined

    if (parts) {
      for (let start = 0; start < parts.length; start++) {
        let spelling = ''

        for (let end = start; end < parts.length; end++) {
          spelling += parts[end]!.trim().toLowerCase()

          if (spelling.length > query.length + 1) {
            break
          }

          if (
            end > start
            && spelling.length >= 4
            && isOneEdit(query, spelling)
          ) {
            return spelling
          }
        }
      }
    }
  }
}

/**
 * Prefer a continuous match, then require every separated term on the same row.
 * @param label - Displayed command name, including any dynamic suffix.
 * @param query - Normalized input without spaces.
 * @param tokens - Normalized words in the original input.
 * @param keywords - Command aliases and context-specific values.
 * @param index - Build-time syllables for the active Chinese locale.
 * @param suffix - Localized settings qualifier, empty for ordinary commands.
 * @param correct - Permit a one-edit fallback in the command palette.
 * @returns Best match with label offsets and optional alternate spelling.
 */
export function findCommandMatch(
  label: string,
  query: string,
  tokens: string[],
  keywords: string[],
  index: Record<string, string[]> | undefined,
  suffix: string,
  correct = false,
) {
  const name = label + suffix
  const matchTerm = (
    term: string,
    { allowPrefixes }: { allowPrefixes: boolean },
  ) => {
    const match =
      findMatch(label, term, keywords, index?.[label])
      ?? (suffix ? findMatch(name, term, [], index?.[name]) : undefined)

    if (match) {
      if (!allowPrefixes && match.rank === SEARCH_RANK.prefix) {
        return
      }

      const hint =
        'keyword' in match
          ? match.keyword
          : match.rank >= SEARCH_RANK.pinyin
            ? (index?.[label] ?? index?.[name])
                ?.slice(match.start, match.end)
                .join('')
                .toLowerCase()
            : undefined

      return {
        ...match,
        hint,
      }
    }

    // Hidden synonyms have no corresponding highlight range.
    if (index && term.length > 1) {
      for (const keyword of keywords) {
        if (!Object.hasOwn(index, keyword)) {
          continue
        }

        const alias = findMatch(keyword, term, [], index[keyword])

        if (alias && (allowPrefixes || alias.rank < SEARCH_RANK.prefix)) {
          const spelling = index[keyword]!.slice(alias.start, alias.end)
            .join('')
            .toLowerCase()

          return {
            rank: SEARCH_RANK.aliasPinyin,
            start: 0,
            end: 0,
            hint: `${keyword} · ${spelling}`,
          }
        }
      }
    }
  }
  const match = matchTerm(query, { allowPrefixes: true })

  if (match) {
    return match
  }

  if (tokens.length > 1) {
    // Require full syllables or initials for independently matched terms.
    const matches = tokens.map(token =>
      matchTerm(token, { allowPrefixes: false }),
    )

    if (matches.every(Boolean)) {
      return {
        rank: SEARCH_RANK.terms,
        start: 0,
        end: 0,
        hint: matches
          .map(item => item?.hint)
          .filter(Boolean)
          .join(' · '),
      }
    }

    return
  }

  const correction =
    correct && findCorrection(query, [label, ...keywords], index)

  if (correction) {
    return {
      rank: SEARCH_RANK.correction,
      start: 0,
      end: 0,
      hint: correction,
    }
  }
}
