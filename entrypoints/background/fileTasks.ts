import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/image'
import { ImageDownloadRequestSchema } from '~/schemas/download/request'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { createLegacyHistory, fileKey } from './fileHistory'
import { downloadImage } from './imageDownload'
import type {
  DownloadRecord,
  DownloadRequest,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'

export const gifPageUrl = () => browser.runtime.getURL('/gif.html')
export const accessPageUrl = () => browser.runtime.getURL('/image-access.html')
const imageKey = (id: number) => `imageSource:${id}`

export const fileTasks = {
  downloadImage,
  ...createLegacyHistory(),
  async storeImages(images: Map<number, ImageDownloadRequest>) {
    await browser.storage.session.set(
      Object.fromEntries(
        Array.from(images, ([id, request]) => [imageKey(id), request]),
      ),
    )
  },
  async readImage(record: DownloadRecord) {
    const key = imageKey(record.id)
    const result = v.safeParse(
      ImageDownloadRequestSchema,
      (await browser.storage.session.get(key))[key],
    )

    if (
      result.success
      && result.output.kind === record.request.kind
      && result.output.postId === record.request.postId
      && result.output.mediaIndex === record.request.mediaIndex
      && (await fileKey(result.output)) === record.fileKey
    ) {
      return result.output
    }
  },
  async removeImages(ids: number[]) {
    if (ids.length) {
      await browser.storage.session.remove(ids.map(imageKey))
    }
  },
  hasAccess: () => browser.permissions.contains(IMAGE_PERMISSION),
  async openAccess() {
    const { id } = await browser.tabs.create({ url: accessPageUrl() })

    if (isUndefined(id)) {
      throw new Error('actionFailed')
    }

    return id
  },
  async ownsTab(tabId: number, image: boolean) {
    return (
      (await browser.tabs.get(tabId).catch(() => undefined))?.url
      === (image ? accessPageUrl() : gifPageUrl())
    )
  },
  async openGifs(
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
      await browser.tabs.update(id, { url: gifPageUrl(), active: true })

      return id
    } catch (error) {
      await Promise.allSettled([
        browser.storage.session.remove(key),
        browser.tabs.remove(id),
      ])

      throw error
    }
  },
  async gifAction(id: number, action: 'start' | 'cancel' | 'retry') {
    const response: unknown = await browser.runtime
      .sendMessage({ type: 'file-task-action', id, action })
      .catch(() => undefined)

    return v.is(AcknowledgementSchema, response)
  },
}
