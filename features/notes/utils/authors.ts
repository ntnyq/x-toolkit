import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import {
  AuthorSchema,
  PostIdSchema,
  UserIdSchema,
} from '~/schemas/shared/identity'
import { readAuthor, readField } from '~/utils/video/entities'

/**
 * Only public identifiers cross the page bridge, including for text-only posts.
 */
const PostAuthorSchema = v.strictObject({
  postId: PostIdSchema,
  userId: UserIdSchema,
  author: AuthorSchema,
})

/**
 * One post and its author, independent of follow status and reading preferences.
 */
export type PostAuthor = v.InferOutput<typeof PostAuthorSchema>

/**
 * Bound each batch received from the page's existing response observer.
 */
export const PostAuthorsSchema = v.strictObject({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal(CAPTURE_MESSAGES.postAuthors),
  items: v.pipe(v.array(PostAuthorSchema), v.maxLength(100)),
})

/**
 * @param tweet - Public result visited by the shared media traversal.
 * @returns The post's own author when both identifiers are valid.
 */
export function readPostAuthor(tweet: Record<string, unknown>) {
  const user = readField(tweet, 'core', 'user_results', 'result')
  const result = v.safeParse(PostAuthorSchema, {
    postId: tweet['rest_id'] ?? readField(tweet, 'legacy', 'id_str'),
    userId:
      readField(user, 'rest_id') ?? readField(tweet, 'legacy', 'user_id_str'),
    author: readAuthor(user),
  })

  return result.success ? result.output : undefined
}
