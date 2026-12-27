import * as v from 'valibot'
import { AuthorSchema } from '~/schemas/shared/identity'
import { isPostId } from '~/utils/video/identity'

/**
 * Rebuild all formats from a decimal ID and optional handle. Never forward
 * query strings, fragments, media indexes or arbitrary page text.
 * @param id - Post snowflake, kept as text to avoid losing precision.
 * @param author - Screen name without @, when known.
 * @returns Locally formatted clipboard text, or no options for replay IDs.
 */
export function buildShareLinks(id: string, author?: string) {
  if (!isPostId(id)) {
    return
  }

  const handle =
    v.is(AuthorSchema, author) && author !== 'i' ? author : undefined
  const path = `${handle ?? 'i'}/status/${id}`
  const clean = `https://x.com/${path}`

  return {
    clean,
    markdown: `[${handle ? `@${handle}` : `X · ${id}`}](${clean})`,
    fx: `https://fxtwitter.com/${path}`,
    vx: `https://vxtwitter.com/${path}`,
  }
}

/**
 * A single post's clipboard options, shared by the X menu and extension pages.
 */
export type ShareLinks = NonNullable<ReturnType<typeof buildShareLinks>>
