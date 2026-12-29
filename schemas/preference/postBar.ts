import * as v from 'valibot'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Actions with working handlers, in the initial display order.
 */
export const POST_ACTIONS = [
  'download',
  'reader',
  'shareCard',
  'copyLink',
  'translate',
  'summary',
  'readStatus',
] as const

/**
 * Keep existing boolean choices and reserve a distinct value for the menu.
 */
const PlacementSchema = v.union([v.boolean(), v.literal('menu')])

/**
 * Clipboard formats supported by the link chooser.
 */
export const LINK_FORMATS = ['clean', 'markdown', 'fx', 'vx'] as const

/**
 * Append new actions to complete legacy orders without accepting missing or duplicate entries.
 */
export const PostBarSchema = v.pipe(
  v.fallback(RecordSchema, {}),
  v.object({
    order: v.fallback(
      v.pipe(
        v.array(v.picklist(POST_ACTIONS)),
        v.check(
          ids =>
            [2, 3, POST_ACTIONS.length].includes(ids.length)
            && POST_ACTIONS.slice(0, ids.length).every(id => ids.includes(id)),
        ),
        v.transform(ids => [...ids, ...POST_ACTIONS.slice(ids.length)]),
      ),
      () => [...POST_ACTIONS],
    ),
    download: v.fallback(PlacementSchema, true),
    reader: v.fallback(PlacementSchema, true),
    shareCard: v.fallback(PlacementSchema, true),
    copyLink: v.fallback(PlacementSchema, true),
    translate: v.fallback(PlacementSchema, true),
    summary: v.fallback(PlacementSchema, true),
    readStatus: v.fallback(PlacementSchema, false),
    linkFormat: v.fallback(v.picklist(LINK_FORMATS), 'clean'),
    /**
     * Always collapse available post actions into the toolkit menu.
     * @default false
     */
    toolboxOnly: v.fallback(v.boolean(), false),
    compact: v.fallback(v.boolean(), true),
    separator: v.fallback(v.boolean(), true),
    display: v.fallback(v.picklist(['auto', 'labels', 'icons']), 'auto'),
  }),
)

/**
 * Restores missing fields and extends orders saved by earlier releases.
 * @param value - Stored post action preferences.
 * @returns Validated layout and action choices.
 */
export function normalizePostBarPreferences(value: unknown) {
  return v.parse(PostBarSchema, value)
}
