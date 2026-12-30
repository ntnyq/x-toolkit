import { expect, test } from 'vitest'
import { PREFERENCE_SECTIONS } from '../../features/preferences/constants/sections'
import {
  getOrderedSections,
  moveSection,
} from '../../features/preferences/utils/sectionOrder'

test('restores defaults for missing or invalid order preferences', () => {
  for (const value of [undefined, null, {}, 'about', [], [false, 'obsolete']]) {
    expect(getOrderedSections(value)).toEqual(PREFERENCE_SECTIONS)
  }
})

test('keeps unique settings and pins Help and About after legacy orders', () => {
  expect(
    getOrderedSections([
      'about',
      'notes',
      null,
      'obsolete',
      'help',
      'notes',
      'downloads',
    ]),
  ).toEqual([
    PREFERENCE_SECTIONS.find(item => item.id === 'notes'),
    ...PREFERENCE_SECTIONS.filter(item => item.id !== 'notes'),
  ])
})

test('moves to either end and round trips IDs without changing the default route', () => {
  const items = PREFERENCE_SECTIONS.slice(0, -2)
  const next = moveSection(items, PREFERENCE_SECTIONS[0], items.length)

  expect(next).toEqual([...items.slice(1), PREFERENCE_SECTIONS[0]])
  expect(getOrderedSections(next.map(item => item.id))).toEqual([
    ...next,
    ...PREFERENCE_SECTIONS.slice(-2),
  ])
  expect(moveSection(next, PREFERENCE_SECTIONS[0], 0)).toEqual(items)
  expect(PREFERENCE_SECTIONS[0].id).toBe('post-bar')
})

test('ignores adjacent drops and arrow keys beyond the list boundaries', () => {
  const items = PREFERENCE_SECTIONS.slice(0, -2)

  for (const gap of [-1, 0, 1, items.length + 1]) {
    expect(moveSection(items, PREFERENCE_SECTIONS[0], gap)).toBe(items)
  }
})

test('inserts the bar before downloads only for older saved orders', () => {
  for (const ids of [
    ['notes', 'downloads', 'player'],
    ['downloads', 'player', 'post-bar'],
  ]) {
    const order = getOrderedSections(ids).map(item => item.id)

    expect(order.slice(0, 4)).toEqual(
      ids.includes('post-bar')
        ? [...ids, 'relationships']
        : ['notes', 'post-bar', 'downloads', 'player'],
    )
    expect(order).toHaveLength(PREFERENCE_SECTIONS.length)
  }
})

test('migration finds the post bar even when another section becomes the default', () => {
  const sections = [...PREFERENCE_SECTIONS]

  try {
    Object.assign(PREFERENCE_SECTIONS, { 0: sections[2], 2: sections[0] })
    const ids = getOrderedSections(['player', 'downloads']).map(
      section => section.id,
    )

    expect(ids.slice(0, 3)).toEqual(['player', 'post-bar', 'downloads'])
    expect(new Set(ids).size).toBe(ids.length)
  } finally {
    Object.assign(PREFERENCE_SECTIONS, sections)
  }
})
