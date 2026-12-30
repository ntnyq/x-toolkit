import * as v from 'valibot'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import { normalizeImageUrl } from '~/utils/video/images'
import { MEME_MESSAGES } from '../constants/messages'

/**
 * Only post photos qualify. Normalization drops tracking parameters and forces HTTPS.
 * @param source - Untrusted image address.
 */
export function getPhotoUrl(source: unknown) {
  const url = normalizeImageUrl(source)

  return url?.startsWith('https://pbs.twimg.com/media/') ? url : undefined
}

/**
 * Never forward page text, credentials or a caller-provided filename.
 */
export const PhotoRequestSchema = v.strictObject({
  type: v.literal(MEME_MESSAGES.save),
  postId: v.pipe(v.string(), v.regex(/^\d{1,25}$/)),
  url: v.pipe(
    v.string(),
    v.check(value => getPhotoUrl(value) === value),
  ),
})

/**
 * Only a digest can identify a local editor shortcut.
 */
export const MemeKeySchema = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))

/**
 * Short responses keep original bytes in extension storage.
 */
export const PhotoResultSchema = v.union([
  v.strictObject({
    status: v.picklist(['added', 'duplicate']),
    hash: MemeKeySchema,
  }),
  v.strictObject({
    status: v.picklist(['permission', 'invalid', 'limit', 'quota', 'failed']),
  }),
])

/**
 * Resolve a single photo from its own permalink, including inside a quoted post.
 * @param target - Hovered or keyboard-focused page element.
 */
export function findPhoto(target: Element) {
  const article = target.closest('article')

  if (!article) {
    return
  }

  const anchor = target.closest<HTMLAnchorElement>('a[href*="/photo/"]')
  const overlay = target.closest('[data-slot="xds-context-menu-trigger"]')
    ?.parentElement?.nextElementSibling
  const link =
    anchor
    ?? (overlay?.matches('a[href*="/photo/"]')
      ? (overlay as HTMLAnchorElement)
      : undefined)

  if (!link || link.closest('article') !== article) {
    return
  }

  const postId = extractPostIdFromUrl(link.href)

  if (!postId || !/\/photo\/[1-9]\d*\/?$/.test(new URL(link.href).pathname)) {
    return
  }

  const images = link.querySelectorAll('img')
  const candidates = images.length
    ? images
    : link.previousElementSibling?.querySelectorAll<HTMLImageElement>(
        '[data-slot="xds-context-menu-trigger"] img',
      )

  if (candidates?.length !== 1) {
    return
  }

  const image = candidates[0]

  if (!image) {
    return
  }

  const url = getPhotoUrl(image.currentSrc || image.src)

  if (!url) {
    return
  }

  return {
    link,
    image,
    postId,
    url,
  }
}
