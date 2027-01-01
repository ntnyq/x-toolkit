import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { BOOKMARK_PATHS } from '~/features/bookmarks/constants'
import { NOTE_LIMITS } from '~/features/notes/constants'
import {
  ArchivePostSchema,
  NonNegativeIntegerSchema,
  UuidSchema,
} from '~/schemas/archive/model'
import { PostIdSchema, UserIdSchema } from '~/schemas/shared/identity'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { BOOKMARK_MESSAGES } from './messageTypes'
import type { BookmarkScope } from './scopes'

/**
 * Bookmarks may include authors other than the signed-in viewer.
 */
const DetailsSchema = v.object({
  ...ArchivePostSchema.entries,
  name: v.optional(v.pipe(v.string(), v.maxLength(256))),
  domains: v.pipe(
    v.array(v.pipe(v.string(), v.regex(/^[\w.-]{1,253}$/))),
    v.maxLength(100),
  ),
  empty: v.boolean(),
})

/**
 * Live observations are the only source of temporary download URLs.
 */
export type Observation = v.InferOutput<typeof DetailsSchema>

/**
 * Cursor values are only compared within one navigation.
 */
const CursorSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(4096))

/**
 * A bounded set of direct timeline entries and any unavailable IDs.
 */
export const PageSchema = v.strictObject({
  cursor: v.optional(CursorSchema),
  next: v.optional(CursorSchema),
  end: v.boolean(),
  posts: v.pipe(v.array(DetailsSchema), v.maxLength(100)),
  unavailable: v.pipe(v.array(PostIdSchema), v.maxLength(100)),
  skipped: NonNegativeIntegerSchema,
})

/**
 * Validated, contiguous portion of the native timeline.
 */
export type Page = v.InferOutput<typeof PageSchema>

/**
 * The polling document requests scrolling only after the previous commit.
 */
export const PollSchema = v.strictObject({
  type: v.picklist([
    BOOKMARK_MESSAGES.readBookmarks,
    BOOKMARK_MESSAGES.verifyBookmarks,
    BOOKMARK_MESSAGES.checkBookmarks,
  ]),
  run: UuidSchema,
  path: v.union([
    v.picklist(BOOKMARK_PATHS),
    v.pipe(v.string(), v.regex(/^\/(?:home|\w{1,30}\/status\/\d{1,25})$/)),
  ]),
  scroll: v.boolean(),
  viewerId: v.optional(UserIdSchema),
})

/**
 * A new document ID invalidates the previous pagination chain.
 */
export const ReplySchema = v.strictObject({
  viewer: ViewerSchema,
  path: v.optional(v.picklist(BOOKMARK_PATHS)),
  documentId: UuidSchema,
  visible: v.boolean(),
  page: v.optional(PageSchema),
  failed: v.optional(v.boolean()),
})

/**
 * Epoch milliseconds restricted to dates JavaScript can display.
 */
export const TimeSchema = v.pipe(
  NonNegativeIntegerSchema,
  v.maxValue(8640000000000000),
)

/**
 * Keep display spelling while enforcing the same length as private note groups.
 */
export const GroupNameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.nonEmpty(),
  v.maxLength(NOTE_LIMITS.group),
  v.regex(/^[^,，、\p{Cc}]+$/u),
)

/**
 * Account-local grouping independent of X folders.
 */
export const GroupSchema = v.strictObject({
  id: UuidSchema,
  name: GroupNameSchema,
  createdAt: TimeSchema,
})

/**
 * Group names are normalized only during comparisons.
 */
export type Group = v.InferOutput<typeof GroupSchema>

/**
 * Portable media metadata excludes addresses, file paths and download history.
 */
const AttachmentSchema = v.strictObject({
  id: v.optional(PostIdSchema),
  source: PostIdSchema,
  kind: v.picklist([
    MEDIA_KINDS.video,
    MEDIA_KINDS.photo,
    MEDIA_KINDS.animatedGif,
    MEDIA_KINDS.replay,
  ]),
  width: v.optional(NonNegativeIntegerSchema),
  height: v.optional(NonNegativeIntegerSchema),
  manual: v.boolean(),
  filename: v.optional(
    v.pipe(v.string(), v.maxLength(255), v.regex(/^[^\\/\p{Cc}]+$/u)),
  ),
})

/**
 * Only portable data can enter an export or a restored snapshot.
 */
export const BookmarkSchema = v.strictObject({
  ...DetailsSchema.entries,
  media: v.pipe(v.array(AttachmentSchema), v.maxLength(17)),
  first: TimeSchema,
  last: TimeSchema,
  order: NonNegativeIntegerSchema,
  groups: v.pipe(v.array(UuidSchema), v.maxLength(NOTE_LIMITS.groups)),
})

/**
 * Durable snapshot for one outer post.
 */
export type Bookmark = v.InferOutput<typeof BookmarkSchema>

/**
 * Collection provenance is local to the current browser profile.
 */
export type StoredBookmark = Bookmark & {
  run?: string
  unavailable?: boolean
  expires?: number
}

/**
 * Counters for a single scan, including partial scans after an interruption.
 */
export type Run = {
  id: string
  started: number
  at: number
  pages: number
  added: number
  updated: number
  existing: number
  skipped: number
  status:
    | 'interrupted'
    | 'stopped'
    | 'end'
    | 'gap'
    | 'failed'
    | 'mismatch'
    | 'storage'
}

/**
 * Every change to the portable library replaces the revision token.
 */
export type Account = v.InferOutput<typeof ViewerSchema> & {
  revision: string
  groups: Group[]
  runs: Run[]
  count: number
  backup?: number
  exported?: { at: number; scope: BookmarkScope }
}
