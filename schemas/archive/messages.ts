import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { ImageUrlSchema } from '~/schemas/shared/media'
import {
  ArchiveMediaRecordSchema,
  ArchiveOptionsSchema,
  ArchivePostSchema,
  ArchiveProfileSchema,
  ArchiveTaskSchema,
  Count,
  Format,
  RelativePath,
  Source,
  Status,
  StoredArchivePostSchema,
  Token,
} from './model'

export const Binding = v.object({
  id: Token,
  run: Token,
  profile: ArchiveProfileSchema,
  text: v.boolean(),
})
export const CapturedProfile = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal('profile'),
  route: v.string(),
  profile: ArchiveProfileSchema,
  posts: v.pipe(v.array(ArchivePostSchema), v.maxLength(100)),
})
const Batch = v.pipe(
  v.custom<unknown[]>(Array.isArray),
  v.maxLength(100),
  v.array(ArchivePostSchema),
)
const Budget = v.pipe(Count, v.minValue(1), v.maxValue(10000))

export const Fingerprint = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
const Access = v.optional(
  v.pipe(v.string(), v.regex(/^[\u{21}-\u{7E}]{10,4096}$/u)),
)

export const actions = [
  'pause',
  'resume',
  'finish',
  'start',
  'suspend',
  'cancel',
  'retry',
  'delete',
  'deleteAccount',
  'check',
  'refill',
] as const
export const ArchiveRequestSchema = v.variant('type', [
  v.strictObject({ type: v.literal('archive-detach'), id: Token, run: Token }),
  v.strictObject({ type: v.literal('open-archive') }),
  v.strictObject({ type: v.literal('archive-get-tasks') }),
  v.strictObject({
    type: v.literal('archive-capture-posts'),
    id: Token,
    run: Token,
    posts: Batch,
  }),
  v.strictObject({
    type: v.literal('archive-create'),
    profile: ArchiveProfileSchema,
    source: Source,
    options: ArchiveOptionsSchema,
    tabId: v.optional(Count),
    budget: Budget,
    access: Access,
    fingerprint: v.optional(Fingerprint),
  }),
  v.strictObject({
    type: v.literal('archive-action'),
    id: Token,
    action: v.picklist(actions),
    tabId: v.optional(Count),
    budget: v.optional(Budget),
    access: Access,
    fingerprint: v.optional(Fingerprint),
  }),
  v.strictObject({
    type: v.literal('archive-page'),
    id: Token,
    offset: Count,
    status: v.optional(Status),
    format: v.optional(Format),
    posts: v.optional(v.boolean()),
    previews: v.optional(v.boolean()),
  }),
  v.strictObject({ type: v.literal('archive-focus'), id: Token }),
  v.strictObject({
    type: v.literal('archive-select-page'),
    id: Token,
    sorts: v.pipe(
      v.array(v.pipe(v.string(), v.maxLength(128))),
      v.nonEmpty(),
      v.maxLength(50),
      v.check(keys => new Set(keys).size === keys.length),
    ),
    selected: v.boolean(),
  }),
  v.strictObject({
    type: v.literal('archive-select'),
    id: Token,
    sort: v.pipe(v.string(), v.maxLength(128)),
    fingerprint: v.optional(Fingerprint),
    action: v.picklist(['toggle', 'retry', 'force']),
  }),
  v.strictObject({
    type: v.literal('archive-local'),
    id: Token,
    run: Token,
    position: Count,
    posts: Batch,
    end: v.boolean(),
  }),
  v.strictObject({
    type: v.literal('archive-claim'),
    id: Token,
    run: Token,
    fingerprint: Fingerprint,
  }),
  v.strictObject({
    type: v.literal('archive-saved'),
    id: Token,
    run: Token,
    submission: Token,
    result: v.optional(
      v.object({ path: RelativePath, bytes: Count, nativeId: Count }),
    ),
    missing: v.boolean(),
  }),
  v.strictObject({ type: v.literal('archive-forget') }),
])
export const ArchiveResponseSchema = v.variant('ok', [
  v.object({
    ok: v.literal(true),
    tasks: v.optional(v.array(ArchiveTaskSchema)),
    task: v.optional(ArchiveTaskSchema),
    profile: v.optional(ArchiveProfileSchema),
    tabId: v.optional(Count),
    items: v.optional(v.array(ArchiveMediaRecordSchema)),
    posts: v.optional(v.array(StoredArchivePostSchema)),
    total: v.optional(Count),
    previews: v.optional(v.record(v.string(), ImageUrlSchema)),
  }),
  v.object({ ok: v.literal(false), error: v.optional(v.string()) }),
])
export type ArchiveRequest = v.InferOutput<typeof ArchiveRequestSchema>
export type ArchiveResponse = v.InferOutput<typeof ArchiveResponseSchema>
