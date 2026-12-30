import { isArray } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FileHistoryRecordSchema } from '~/schemas/fileJob/history'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { sha256Hex } from '~/utils/sha256Hex'
import { normalizeImageUrl } from '~/utils/video/images'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'

const IMAGE_HISTORY = 'imageDownloadHistory'
const GIF_HISTORY = 'gifDownloadHistory'

type FileRequest = Extract<
  DownloadRecord['request'],
  { type: typeof FILE_JOB_MESSAGES.fileTask }
>

/**
 * Lists the preferred GIF key first and includes the legacy post position for lookups.
 */
function getGifKeys(
  request: Pick<FileRequest, 'postId' | 'mediaIndex' | 'mediaId'>,
) {
  const position = `${request.postId}/${request.mediaIndex}`

  return request.mediaId ? [`gif:${request.mediaId}`, position] : [position]
}

/**
 * Keeps source URLs out of persistent download records and the duplicate index.
 *
 * @param request - Image or GIF request whose identity determines the file key.
 */
export function getFileKey(request: DownloadRequest) {
  return sha256Hex(
    request.type === DOWNLOAD_MESSAGES.downloadImage
      ? request.url
      : getGifKeys(request)[0]!,
  )
}

async function readLegacy(key: typeof IMAGE_HISTORY | typeof GIF_HISTORY) {
  const raw: unknown = (await browser.storage.local.get(key))[key]

  if (!isArray(raw)) {
    return []
  }

  return raw.flatMap(value => {
    const parsed = v.safeParse(FileHistoryRecordSchema, value)

    return parsed.success ? [parsed.output] : []
  })
}

/**
 * Older releases wrote separate indexes. Only this serialized manager still removes entries.
 */
export function createLegacyHistory() {
  let images: Awaited<ReturnType<typeof readLegacy>> | undefined
  let gifs: Awaited<ReturnType<typeof readLegacy>> | undefined
  const imageKeys = new Map<string, string>()

  async function readImages() {
    if (!images) {
      const entries = await readLegacy(IMAGE_HISTORY)

      await Promise.all(
        entries.map(async item => {
          const url = normalizeImageUrl(item.key)

          if (url) {
            imageKeys.set(item.key, await sha256Hex(url))
          }
        }),
      )
      images = entries
    }

    return images
  }

  async function readGifs() {
    return (gifs ??= await readLegacy(GIF_HISTORY))
  }

  /**
   * A reused native ID or a deleted file must not trigger a legacy prompt.
   *
   * @param request - Photo or animation to check against legacy history.
   * @param key - Hashed source URL used for image lookups.
   */
  async function hasLegacyDownload(request: DownloadRequest, key: string) {
    const previous =
      request.type === DOWNLOAD_MESSAGES.downloadImage
        ? (await readImages()).find(item => imageKeys.get(item.key) === key)
        : (await readGifs()).find(item =>
            getGifKeys(request).includes(item.key),
          )

    if (!previous) {
      return false
    }

    const [native] = await browser.downloads.search({ id: previous.id })

    return (
      native?.state === DOWNLOAD_STATES.complete
      && native.exists
      && native.byExtensionId === browser.runtime.id
      && native.url === previous.url
    )
  }

  async function clearLegacyDownloads(records: DownloadRecord[], all = false) {
    const photos = new Set<string>()
    const animations = new Set<string>()

    for (const { request, fileKey } of records) {
      if (request.type !== FILE_JOB_MESSAGES.fileTask) {
        continue
      }

      if (request.kind === MEDIA_KINDS.animatedGif) {
        for (const key of getGifKeys(request)) {
          animations.add(key)
        }
      } else if (fileKey) {
        photos.add(fileKey)
      }
    }

    if (all || photos.size) {
      const entries = await readImages()
      const retained = entries.filter(
        item => !all && !photos.has(imageKeys.get(item.key) ?? ''),
      )

      if (retained.length !== entries.length) {
        await browser.storage.local.set({ [IMAGE_HISTORY]: retained })
        images = retained

        for (const item of entries) {
          if (!retained.includes(item)) {
            imageKeys.delete(item.key)
          }
        }
      }
    }

    if (all || animations.size) {
      const entries = await readGifs()
      const retained = entries.filter(item => !all && !animations.has(item.key))

      if (retained.length !== entries.length) {
        await browser.storage.local.set({ [GIF_HISTORY]: retained })
        gifs = retained
      }
    }
  }

  return {
    hasLegacyDownload,
    clearLegacyDownloads,
  }
}
