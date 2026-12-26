import { expect, test } from 'vitest'
import { PREFERENCE_SECTIONS } from '../../features/preferences/constants/sections'
import {
  getOrderedSections,
  moveSection,
} from '../../features/preferences/sectionOrder'

test('restores defaults for missing or invalid order preferences', () => {
  for (const value of [undefined, null, {}, 'about', [], [false, 'obsolete']]) {
    expect(getOrderedSections(value)).toEqual(PREFERENCE_SECTIONS)
  }
})

test('keeps known IDs once and appends new sections in default order', () => {
  expect(
    getOrderedSections(['about', null, 'obsolete', 'about', 'downloads']),
  ).toEqual([PREFERENCE_SECTIONS.at(-1), ...PREFERENCE_SECTIONS.slice(0, -1)])
})

test('moves to either end and round trips IDs without changing the default route', () => {
  const items = [...PREFERENCE_SECTIONS]
  const next = moveSection(items, PREFERENCE_SECTIONS[0], items.length)

  expect(next).toEqual([...items.slice(1), PREFERENCE_SECTIONS[0]])
  expect(getOrderedSections(next.map(item => item.id))).toEqual(next)
  expect(moveSection(next, PREFERENCE_SECTIONS[0], 0)).toEqual(items)
  expect(PREFERENCE_SECTIONS[0].id).toBe('downloads')
})

test('ignores adjacent drops and arrow keys beyond the list boundaries', () => {
  const items = [...PREFERENCE_SECTIONS]

  for (const gap of [-1, 0, 1, items.length + 1]) {
    expect(moveSection(items, PREFERENCE_SECTIONS[0], gap)).toBe(items)
  }
})
