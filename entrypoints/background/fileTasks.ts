import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { ImageDownloadRequestSchema } from '~/schemas/download/request'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { createLegacyHistory, getFileKey } from './fileHistory'
import { downloadImage } from './imageDownload'
import type {
  DownloadRecord,
  DownloadRequest,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { FileJobAction } from '~/schemas/fileJob/actions'

export const getGifPageUrl = () => browser.runtime.getURL('/gif.html')
export const getImageAccessPageUrl = () =>
  browser.runtime.getURL('/image-access.html')
const getImageSourceKey = (id: number) => `imageSource:${id}`

export const fileTasks = {
  downloadImage,
  ...createLegacyHistory(),
  async storeImageRequests(images: Map<number, ImageDownloadRequest>) {
    await browser.storage.session.set(
      Object.fromEntries(
        Array.from(images, ([id, request]) => [getImageSourceKey(id), request]),
      ),
    )
  },
  async readImageRequest(record: DownloadRecord) {
    const key = getImageSourceKey(record.id)
    const result = v.safeParse(
      ImageDownloadRequestSchema,
      (await browser.storage.session.get(key))[key],
    )

    if (
      result.success
      && result.output.kind === record.request.kind
      && result.output.postId === record.request.postId
      && result.output.mediaIndex === record.request.mediaIndex
      && (!record.request.mediaId
        || result.output.mediaId === record.request.mediaId)
      && (await getFileKey(result.output)) === record.fileKey
    ) {
      return result.output
    }
  },
  async removeImageRequests(ids: number[]) {
    if (ids.length) {
      await browser.storage.session.remove(ids.map(getImageSourceKey))
    }
  },
  hasImagePermission: () => browser.permissions.contains(IMAGE_PERMISSION),
  async openImageAccessPage() {
    const { id } = await browser.tabs.create({ url: getImageAccessPageUrl() })

    if (isUndefined(id)) {
      throw new Error('actionFailed')
    }

    return id
  },
  async ownsTab(tabId: number, image: boolean) {
    return (
      (await browser.tabs.get(tabId).catch(() => undefined))?.url
      === (image ? getImageAccessPageUrl() : getGifPageUrl())
    )
  },
  async openGifJobPage(
    gifs: Map<number, DownloadRequest>,
    { filenameTemplate, saveAs }: DownloadPreferences,
    directories?: string[],
  ) {
    const { id } = await browser.tabs.create({
      url: 'about:blank',
      active: false,
    })

    if (isUndefined(id)) {
      throw new Error('actionFailed')
    }

    const key = `gifJob:${id}`

    try {
      await browser.storage.session.set({
        [key]: {
          requests: [...gifs.values()],
          queueIds: [...gifs.keys()],
          directories,
          filenameTemplate,
          saveAs,
        },
      })
      await browser.tabs.update(id, { url: getGifPageUrl(), active: true })

      return id
    } catch (error) {
      await Promise.allSettled([
        browser.storage.session.remove(key),
        browser.tabs.remove(id),
      ])

      throw error
    }
  },
  async sendGifTaskAction(id: number, action: FileJobAction, pageId?: string) {
    if (!pageId) {
      return false
    }

    const response: unknown = await browser.runtime
      .sendMessage({
        type: FILE_JOB_MESSAGES.fileTaskAction,
        id,
        action,
        pageId,
      })
      .catch(() => undefined)

    return v.is(AcknowledgementSchema, response)
  },
}
