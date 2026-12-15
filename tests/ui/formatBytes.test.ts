import { expect, test } from 'vitest'
import { formatBytes } from '../../utils/formatBytes'

test('formats binary byte boundaries and keeps the localized unknown label', () => {
  for (const [bytes, expected] of [
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1.0 KB'],
    [1536, '1.5 KB'],
    [1024 ** 2 - 1, '1024.0 KB'],
    [1024 ** 2, '1.0 MB'],
    [1024 ** 3 - 1, '1024.0 MB'],
    [1024 ** 3, '1024.0 MB'],
  ] as const) {
    expect(formatBytes(bytes)).toBe(expected)
  }

  for (const bytes of [-1, Number.NaN, Infinity]) {
    expect(formatBytes(bytes, 'Unknown in this locale')).toBe(
      'Unknown in this locale',
    )
  }
})
