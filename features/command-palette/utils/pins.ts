import { getCommandKey } from './toggles'

/**
 * Keep the first occurrence of each identifier from local storage.
 * @param value - Untrusted extension preference.
 * @returns Unique, nonempty command identifiers in stored order.
 */
export function getCommandIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [
        ...new Set(
          value
            .filter(id => typeof id === 'string' && id.length)
            .map(getCommandKey),
        ),
      ]
    : []
}

/**
 * Reconcile the original pin chronology with edits made by older clients.
 * @param pins - Current manual order.
 * @param history - Most recently pinned first, absent before the first reorder.
 * @returns A reset order containing exactly the current pins.
 */
export function getPinHistory(pins: string[], history: unknown) {
  const ids = getCommandIds(history)

  return [
    ...pins.filter(id => !ids.includes(id)),
    ...ids.filter(id => pins.includes(id)),
  ]
}

/**
 * Move a command to the target row in the latest saved list.
 * @param pins - Includes commands unavailable on the current page.
 * @param id - Dragged or keyboard-selected pin.
 * @param target - Identifier at the requested destination.
 * @returns The unchanged list if another tab removed either row.
 */
export function movePin(pins: string[], id: string, target: string) {
  const index = pins.indexOf(target)

  if (index === -1 || id === target || !pins.includes(id)) {
    return pins
  }

  const next = pins.filter(key => key !== id)

  next.splice(index, 0, id)

  return next
}
