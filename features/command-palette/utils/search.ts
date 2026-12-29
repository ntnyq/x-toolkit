/**
 * Ignore case and spaces between syllables, including full-width spaces.
 * @param text - Command name, alias or user input.
 * @returns Normalized search text.
 */
export function normalizeQuery(text: string) {
  return text.toLowerCase().replaceAll(/\s/g, '')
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
      rank: name === query ? 0 : 1,
      start: chars[offset] ?? 0,
      end: query ? (chars[offset + query.length - 1] ?? 0) + 1 : 0,
    }
  }

  if (keywords.some(keyword => normalizeQuery(keyword).includes(query))) {
    return {
      rank: 2,
      start: 0,
      end: 0,
    }
  }

  if (!syllables || !/^[a-z]+$/.test(query)) {
    return
  }

  // Try full syllables and initials before mixed prefixes. Each offset is
  // visited once per character even when several prefixes share a spelling.
  for (const rank of [3, 4, 5]) {
    for (let start = 0; start < syllables.length; start++) {
      let offsets = new Set([0])

      for (let i = start; i < syllables.length && offsets.size; i++) {
        const next = new Set<number>()
        const word = syllables[i]!.toLowerCase()

        for (const offset of offsets) {
          for (
            let n = rank === 3 ? word.length : 1;
            n <= (rank === 4 ? 1 : word.length);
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
