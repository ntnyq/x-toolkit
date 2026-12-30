import { PREFERENCE_SECTIONS } from '../constants/sections'
import type { Section } from '../types'

/**
 * Keeps the first occurrence of each known ID and appends new sections.
 * @param value - Untrusted local preference from any extension version.
 * @returns Every current section exactly once.
 */
export function getOrderedSections(value: unknown): Section[] {
  const remaining = new Set<Section>(PREFERENCE_SECTIONS)
  const ordered: Section[] = []

  if (Array.isArray(value)) {
    // Older orders lack the bar. Keep Downloads and its neighbors in place.
    const postBar = PREFERENCE_SECTIONS.find(
      section => section.id === 'post-bar',
    )

    for (const id of value) {
      const item = PREFERENCE_SECTIONS.find(section => section.id === id)

      // Ignore legacy positions for the two permanent footer links.
      if (
        item
        && item.id !== 'help'
        && item.id !== 'about'
        && remaining.delete(item)
      ) {
        if (
          id === 'downloads'
          && postBar
          && !value.includes(postBar.id)
          && remaining.delete(postBar)
        ) {
          ordered.push(postBar)
        }

        ordered.push(item)
      }
    }
  }

  return [...ordered, ...remaining]
}

/**
 * Moves one item to a gap measured before removing the source.
 * @param items - Current navigation order.
 * @param item - Section held by the handle.
 * @param gap - Index before a row, or the list length to append.
 * @returns The original array for cancelled or ineffective moves.
 */
export function moveSection(items: Section[], item: Section, gap: number) {
  const index = items.indexOf(item)
  const target = gap > index ? gap - 1 : gap

  if (index === -1 || target === index || gap < 0 || gap > items.length) {
    return items
  }

  const next = items.slice()

  next.splice(index, 1)
  next.splice(target, 0, item)

  return next
}
