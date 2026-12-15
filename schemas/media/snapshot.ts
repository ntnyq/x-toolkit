import { filterFalsy } from '@ntnyq/utils'
import * as v from 'valibot'
import { PostIdSchema } from '~/schemas/shared/identity'
import { RecordSchema } from '~/schemas/shared/object'
import { MediaPostSchema } from './post'

/**
 * A popup can still display valid posts from a partially malformed snapshot.
 * The current page can point to a post or a standalone broadcast.
 */
export const PageMediaSnapshotSchema = v.pipe(
  RecordSchema,
  v.object({
    /**
     * Whether the page capture script has signaled readiness.
     * @default false
     */
    captureReady: v.fallback(v.boolean(), false),
    currentPostId: v.fallback(
      v.optional(
        v.union([
          PostIdSchema,
          v.pipe(v.string(), v.regex(/^broadcast-[\w-]{1,40}$/)),
        ]),
      ),
      undefined,
    ),
    posts: v.pipe(
      v.array(v.fallback(v.optional(MediaPostSchema), undefined)),
      v.transform(posts => filterFalsy(posts)),
    ),
  }),
)
