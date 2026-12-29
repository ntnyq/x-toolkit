import { expect, test } from 'vitest'
import { matchShortcut } from '~/features/memes/utils/shortcut'

test.each([
  [':吃瓜', ':吃瓜'],
  ['hello ：huigun', '：huigun'],
  ['\n:nsdd', ':nsdd'],
  ['\u{A0}:fix-1', ':fix-1'],
  ['one :a :b', ':b'],
])('matches the last shortcut in %s', (prefix, token) => {
  expect(matchShortcut(prefix)).toBe(token)
})

test.each([
  ':',
  '12:30',
  'https://x.com/:test',
  'hello:world',
  '::test',
  ':test ',
  ':a/b',
  'mailto:hello',
  ':😃',
  `:${'a'.repeat(49)}`,
])('ignores non-shortcut %s', prefix => {
  expect(matchShortcut(prefix)).toBeUndefined()
})
