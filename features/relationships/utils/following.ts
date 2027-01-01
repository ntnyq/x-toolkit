import * as v from 'valibot'
import { AuthorSchema, UserIdSchema } from '~/schemas/shared/identity'
import { readAuthor, readField } from '~/utils/video/entities'
import { RELATIONSHIP_DIRECTIONS } from '../constants/directory'

/**
 * Exact profile count, excluding abbreviated display strings.
 */
export const TotalSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(0))

/**
 * Optional public profile fields may be missing in earlier snapshots.
 * Only explicit confirmation in both directions qualifies a non-follower.
 */
const MemberSchema = v.object({
  id: UserIdSchema,
  handle: AuthorSchema,
  name: v.fallback(v.optional(v.pipe(v.string(), v.maxLength(256))), undefined),
  avatar: v.fallback(
    v.optional(
      v.pipe(
        v.string(),
        v.maxLength(2048),
        v.regex(/^https:\/\/pbs\.twimg\.com\/profile_images\/[\w-]+\/[\w.-]+$/),
      ),
    ),
    undefined,
  ),
  followers: v.fallback(v.optional(TotalSchema), undefined),
  verified: v.fallback(v.optional(v.boolean()), undefined),
  status: v.picklist([
    RELATIONSHIP_DIRECTIONS.mutual,
    RELATIONSHIP_DIRECTIONS.outgoing,
    RELATIONSHIP_DIRECTIONS.unknown,
  ]),
})

/**
 * Minimal persistent account details.
 */
export type Member = v.InferOutput<typeof MemberSchema>

/**
 * Bound native continuation values before saving them in a local checkpoint.
 */
export const CursorSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(4096),
)

/**
 * Validate normalized evidence at both page and extension boundaries.
 */
export const EvidenceSchema = v.variant('kind', [
  v.object({
    kind: v.literal('profile'),
    id: UserIdSchema,
    total: TotalSchema,
  }),
  v.object({
    kind: v.literal('page'),
    id: UserIdSchema,
    cursor: v.optional(CursorSchema),
    next: v.optional(CursorSchema),
    end: v.boolean(),
    members: v.pipe(v.array(MemberSchema), v.maxLength(200)),
  }),
  v.object({ kind: v.literal('failed') }),
  v.object({ kind: v.literal('network') }),
])

/**
 * Pages supplied by the native Following timeline.
 */
export type FollowingPage = Extract<
  v.InferOutput<typeof EvidenceSchema>,
  { kind: 'page' }
>

/**
 * Read only the root profile, excluding nested suggestions and post authors.
 * @param payload - Embedded or network profile result.
 * @returns A profile with an exact following count when available.
 */
export function readFollowingTotal(payload: unknown) {
  const user =
    readField(payload, 'data', 'user', 'result')
    ?? readField(payload, 'data', 'user_result_by_screen_name', 'result')
  const result = v.safeParse(EvidenceSchema, {
    kind: 'profile',
    id: readField(user, 'rest_id'),
    total:
      readField(user, 'relationship_counts', 'following')
      ?? readField(user, 'legacy', 'friends_count'),
  })

  return result.success ? result.output : undefined
}

/**
 * Extract only direct account rows and the native bottom continuation.
 * @param url - X Following request with its original variables.
 * @param payload - Successful JSON response.
 * @returns A validated page or an explicit failure for malformed responses.
 */
export function parseFollowingPage(
  url: URL,
  payload: unknown,
): v.InferOutput<typeof EvidenceSchema> {
  const failed = { kind: 'failed' } as const
  let variables: unknown

  try {
    variables = JSON.parse(url.searchParams.get('variables') ?? '')
  } catch {
    return failed
  }

  const id = readField(variables, 'userId')
  const root = readField(payload, 'data', 'user', 'result')
  const timeline =
    readField(root, 'timeline', 'timeline')
    ?? readField(root, 'timeline_v2', 'timeline')
    ?? readField(root, 'timeline')
  const instructions = readField(timeline, 'instructions')
  const errors = readField(payload, 'errors')

  if (
    !Array.isArray(instructions)
    || (errors !== undefined && (!Array.isArray(errors) || errors.length))
    || (readField(root, 'rest_id') !== undefined
      && readField(root, 'rest_id') !== id)
  ) {
    return failed
  }

  const members = []
  const bottom = []
  let hasReachedEnd = false

  for (const instruction of instructions) {
    if (
      readField(instruction, 'type') === 'TimelineTerminateTimeline'
      && readField(instruction, 'direction') === 'Bottom'
    ) {
      hasReachedEnd = true
    }

    const entries = readField(instruction, 'entries') ?? [
      readField(instruction, 'entry'),
    ]

    if (!Array.isArray(entries)) {
      return failed
    }

    for (const entry of entries) {
      const content = readField(entry, 'content')

      if (readField(content, 'cursorType') === 'Bottom') {
        bottom.push(readField(content, 'value'))
      }

      const key = readField(entry, 'entryId')

      if (typeof key !== 'string' || !key.startsWith('user-')) {
        continue
      }

      const user = readField(content, 'itemContent', 'user_results', 'result')
      const target = readField(user, 'rest_id')

      if (
        typeof target !== 'string'
        || key !== `user-${target}`
        || target === id
      ) {
        return failed
      }

      const following = readField(
        user,
        'relationship_perspectives',
        'following',
      )
      const back = readField(user, 'relationship_perspectives', 'followed_by')

      // Either badge source can confirm verification independently.
      const blue = readField(user, 'is_blue_verified')
      const legacy = readField(user, 'legacy', 'verified')

      members.push({
        id: target,
        handle: readAuthor(user),
        name:
          readField(user, 'core', 'name') ?? readField(user, 'legacy', 'name'),
        avatar:
          readField(user, 'avatar', 'image_url')
          ?? readField(user, 'legacy', 'profile_image_url_https'),
        followers:
          readField(user, 'relationship_counts', 'followers')
          ?? readField(user, 'legacy', 'followers_count'),
        verified: blue === true || legacy === true ? true : (blue ?? legacy),
        status:
          following === true && typeof back === 'boolean'
            ? back
              ? RELATIONSHIP_DIRECTIONS.mutual
              : RELATIONSHIP_DIRECTIONS.outgoing
            : RELATIONSHIP_DIRECTIONS.unknown,
      })
    }
  }

  if (!hasReachedEnd && (bottom.length !== 1 || !bottom[0])) {
    return failed
  }

  const page = v.safeParse(EvidenceSchema, {
    kind: 'page',
    id,
    cursor: readField(variables, 'cursor'),
    next: hasReachedEnd ? undefined : bottom[0],
    end: hasReachedEnd,
    members,
  })

  return page.success ? page.output : failed
}

/**
 * Revalidate the entire cursor chain, including any saved prefix, before replacing the list.
 * @param viewerId - Verified profile owner.
 * @param total - Following count from that profile.
 * @returns A single-use accumulator for native list responses.
 */
export function createFollowingScan(viewerId: string, total: number) {
  const members = new Map<string, Member>()
  const cursors = new Set<string>()
  let expected: string | undefined
  let isFinished = false

  return (page: v.InferOutput<typeof EvidenceSchema>) => {
    if (
      isFinished
      || page.kind !== 'page'
      || page.id !== viewerId
      || page.cursor !== expected
      || (!page.end && (!page.next || cursors.has(page.next)))
    ) {
      throw new Error('Invalid following continuation')
    }

    for (const member of page.members) {
      if (member.id === viewerId) {
        throw new Error('Invalid following member')
      }

      const old = members.get(member.id)

      if (old && old.status !== member.status) {
        member.status = RELATIONSHIP_DIRECTIONS.unknown
      }

      members.set(member.id, member)
    }

    if (members.size > total || (page.end && members.size !== total)) {
      throw new Error('Following count mismatch')
    }

    expected = page.next

    if (expected) {
      cursors.add(expected)
    }

    isFinished = page.end

    return {
      count: members.size,
      complete: isFinished ? [...members.values()] : undefined,
    }
  }
}
