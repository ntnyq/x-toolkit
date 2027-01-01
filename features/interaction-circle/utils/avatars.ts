import { readBoundedBlob } from '~/features/file-jobs/utils/readBlob'
import type { CircleProfile } from '../types'

/**
 * Limit compressed data per avatar, even for chunked transfers.
 */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024

/**
 * Load only public raster avatars. Resize before retaining pixels in memory.
 * @param url - Captured public profile URL.
 * @param size - Maximum retained side in pixels.
 * @param signal - Shared cancellation for one preview.
 * @returns Square bitmap or a missing value for unsupported profiles.
 */
async function fetchAvatar(url: string, size: number, signal: AbortSignal) {
  if (
    !/^https:\/\/pbs\.twimg\.com\/profile_images\/[\w-]+\/[\w-][\w.-]*$/.test(
      url,
    )
  ) {
    return
  }

  const controller = new AbortController()
  const abort = () => controller.abort()
  // Do not leave export blocked by an unresponsive image host.
  const timer = setTimeout(abort, 8000)

  signal.addEventListener('abort', abort, { once: true })

  try {
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    const mime = response.headers.get('content-type')?.split(';')[0]

    if (!mime || !/^image\/(?:png|jpeg|webp)$/.test(mime)) {
      await response.body?.cancel()

      return
    }

    const blob = await readBoundedBlob(response, mime, MAX_AVATAR_BYTES)

    controller.signal.throwIfAborted()

    return await createImageBitmap(blob, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: 'high',
    })
  } finally {
    signal.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}

/**
 * Source URL and decoded side for each live bitmap, without extending its lifetime.
 */
const avatarKeyByImage = new WeakMap<ImageBitmap, string>()

/**
 * Release all decoded portraits on account change or page disposal.
 * @param images - Account-scoped bitmap cache.
 */
export function clearAvatars(images: Map<string, ImageBitmap>) {
  for (const image of images.values()) {
    image.close()
  }

  images.clear()
}

/**
 * Fetch six portraits at a time. The caller closes retained bitmaps on disposal.
 * @param profiles - Owner followed by the displayed ranking.
 * @param signal - Superseded query or unmounted preview.
 * @param images - Bitmaps indexed by user ID, shared across filters for the same account.
 * @param onProgress - Report settled portraits, including placeholders.
 */
export async function loadAvatars(
  profiles: CircleProfile[],
  signal: AbortSignal,
  images: Map<string, ImageBitmap>,
  onProgress: () => void,
) {
  const queue = profiles.entries()
  // Keep decoded memory under 50 MiB across a thousand participants.
  const size = Math.min(
    400,
    Math.floor(Math.sqrt((12 * 1024 * 1024) / profiles.length)),
  )

  const keyById = new Map(
    profiles.map(({ userId, avatarUrl }, index) => [
      userId,
      `${index === 0 ? 400 : size}:${avatarUrl}`,
    ]),
  )

  for (const [id, image] of images) {
    if (!keyById.has(id) || keyById.get(id) !== avatarKeyByImage.get(image)) {
      image.close()
      images.delete(id)
    }
  }

  async function worker() {
    for (const [index, profile] of queue) {
      if (signal.aborted) {
        return
      }

      const url = profile.avatarUrl

      if (url && !images.has(profile.userId)) {
        const side = index === 0 ? 400 : size
        const preferred = url.replace(/_normal(?=\.[^.]+$)/, () =>
          side > 200 ? '_400x400' : '_200x200',
        )
        let image = await fetchAvatar(preferred, side, signal).catch(
          () => undefined,
        )

        if (!image && preferred !== url && !signal.aborted) {
          image = await fetchAvatar(url, side, signal).catch(() => undefined)
        }

        if (signal.aborted) {
          image?.close()

          return
        }

        if (image) {
          avatarKeyByImage.set(image, keyById.get(profile.userId)!)
          images.set(profile.userId, image)
        }
      }

      onProgress()
    }
  }

  await Promise.all(Array.from({ length: 6 }, worker))
}
