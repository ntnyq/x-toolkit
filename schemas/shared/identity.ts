import * as v from 'valibot'
import { isBroadcastId, isPostId } from '~/utils/video/identity'

/**
 * Decimal post ID kept as text to preserve the full snowflake.
 */
export const PostIdSchema = v.pipe(v.string(), v.check<string>(isPostId))

/**
 * Stable media IDs use the same decimal format after the media key prefix is removed.
 */
export const MediaIdSchema = PostIdSchema

/**
 * Broadcast ID shared by replay routes, timeline cards and captured metadata.
 */
export const BroadcastIdSchema = v.pipe(
  v.string(),
  v.check<string>(isBroadcastId),
)

/**
 * Screen name without the leading @, including legacy names up to 30 characters.
 */
export const AuthorSchema = v.pipe(v.string(), v.regex(/^\w{1,30}$/))

/**
 * Decimal account ID preserved without numeric rounding.
 */
export const UserIdSchema = PostIdSchema
