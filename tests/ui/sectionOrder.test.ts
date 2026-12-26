import { expect, test } from 'vitest'
import { sections } from '../../features/preferences/constants/sections'
import {
  getOrderedSections,
  moveSection,
} from '../../features/preferences/sectionOrder'

test('restores defaults for missing or invalid order preferences', () => {
  for (const value of [undefined, null, {}, 'about', [], [false, 'obsolete']]) {
    expect(getOrderedSections(value)).toEqual(sections)
  }
})

test('keeps known IDs once and appends new sections in default order', () => {
  expect(
    getOrderedSections(['about', null, 'obsolete', 'about', 'downloads']),
  ).toEqual([sections.at(-1), ...sections.slice(0, -1)])
})

test('moves to either end and round trips IDs without changing the default route', () => {
  const items = [...sections]
  const next = moveSection(items, sections[0], items.length)

  expect(next).toEqual([...items.slice(1), sections[0]])
  expect(getOrderedSections(next.map(item => item.id))).toEqual(next)
  expect(moveSection(next, sections[0], 0)).toEqual(items)
  expect(sections[0].id).toBe('downloads')
})

test('ignores adjacent drops and arrow keys beyond the list boundaries', () => {
  const items = [...sections]

  for (const gap of [-1, 0, 1, items.length + 1]) {
    expect(moveSection(items, sections[0], gap)).toBe(items)
  }
})
