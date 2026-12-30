import * as v from 'valibot'
import { expect, test } from 'vitest'
import { parseAliases } from '~/features/command-palette/utils/aliases'
import { CommandChangeSchema } from '~/features/command-palette/utils/changes'

test('checks alias limits consistently in the editor and background messages', () => {
  const valid = (names: string[]) =>
    v.is(CommandChangeSchema, { action: 'alias', id: 'settings', names })
  const names = ['😀'.repeat(32), 'b', 'c', 'd', 'e']

  expect(parseAliases(names.join(','))).toEqual(names)
  expect(valid(names)).toBe(true)

  for (const invalid of [
    [...names, 'f'],
    ['😀'.repeat(33)],
    ['a'.repeat(33)],
    ['@user'],
    ['#media'],
    ['>settings'],
  ]) {
    expect(parseAliases(invalid.join(','))).toBeUndefined()
    expect(valid(invalid)).toBe(false)
  }
})
