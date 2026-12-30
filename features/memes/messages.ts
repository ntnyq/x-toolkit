import * as v from 'valibot'
import {
  MAX_BYTES,
  MAX_IMPORT_FILENAME_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
} from './constants/limits'
import { MEME_MESSAGES } from './constants/messages'
import { MemeKeySchema } from './utils/photo'

/**
 * Reject arbitrary object stores and extension navigation targets.
 */
export const PickerRequestSchema = v.union([
  v.strictObject({
    type: v.literal(MEME_MESSAGES.import),
    name: v.pipe(
      v.string(),
      v.minLength(1),
      v.maxLength(MAX_IMPORT_FILENAME_LENGTH),
    ),
    data: v.pipe(
      v.string(),
      v.minLength(4),
      v.maxLength(Math.ceil(MAX_BYTES / 3) * 4),
      v.base64(),
    ),
  }),
  v.strictObject({
    type: v.literal(MEME_MESSAGES.list),
    query: v.pipe(v.string(), v.maxLength(MAX_SEARCH_QUERY_LENGTH)),
    group: v.nullable(v.string()),
    preferred: v.optional(MemeKeySchema),
    offset: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  v.strictObject({
    type: v.literal(MEME_MESSAGES.read),
    hash: MemeKeySchema,
    original: v.boolean(),
  }),
  v.strictObject({ type: v.literal(MEME_MESSAGES.used), hash: MemeKeySchema }),
  v.strictObject({ type: v.literal(MEME_MESSAGES.manage) }),
])

/**
 * Omit private tags, source IDs and usage history from search responses.
 */
export const PickerPageSchema = v.strictObject({
  items: v.array(
    v.strictObject({
      hash: MemeKeySchema,
      name: v.string(),
      pinned: v.boolean(),
      gifFrames: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
    }),
  ),
  groups: v.array(v.string()),
  more: v.boolean(),
})
