import { isString } from '@ntnyq/utils'
import { MAX_RGB_CHANNEL } from '~/constants/theme'

/**
 * Parses opaque RGB colors with integer channels, rejecting CSS expressions and alpha.
 *
 * @param value - Three comma- or space-separated channels, optionally wrapped in `rgb()`.
 * @returns Canonical RGB CSS, or undefined when a channel or syntax is invalid.
 */
export function parseThemeColor(value: unknown): string | undefined {
  if (!isString(value)) {
    return undefined
  }

  const input = value.trim()
  const body = /^rgb\((.*)\)$/i.exec(input)?.[1] ?? input
  const match =
    /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(body.trim())
    ?? /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/.exec(body.trim())

  if (!match) {
    return undefined
  }

  const channels = match.slice(1).map(Number)

  if (channels.some(channel => channel > MAX_RGB_CHANNEL)) {
    return undefined
  }

  return `rgb(${channels.join(', ')})`
}
