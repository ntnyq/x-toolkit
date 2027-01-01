import * as v from 'valibot'
import { browser } from '#imports'
import { BOOKMARK_LIBRARY_PATH } from '~/features/bookmarks/constants'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { DownloadRequestsSchema } from '~/schemas/download/request'
import { GifDownloadFormatSchema } from '~/schemas/preference/download'
import { AuthorSchema, UserIdSchema } from '~/schemas/shared/identity'
import { isAllowedSender } from '~/utils/extension/sender'
import type { DownloadManager, MessageContext } from './context'

/**
 * Restrict batch downloads to the library and validate account handoffs.
 * @param context - Browser message, original sender and response channel.
 * @param manager - Shared serialized download manager.
 * @returns True only when the response channel must remain open.
 */
export function handleBookmarks(
  context: MessageContext,
  manager: DownloadManager,
) {
  const { type, message, sender, sendResponse } = context
  const popupUrl = browser.runtime.getURL('/popup.html')

  if (type === BOOKMARK_MESSAGES.openBookmarks) {
    const parsed = v.safeParse(
      v.union([
        v.strictObject({
          type: v.literal(BOOKMARK_MESSAGES.openBookmarks),
        }),
        v.strictObject({
          type: v.literal(BOOKMARK_MESSAGES.openBookmarks),
          author: AuthorSchema,
          viewerId: v.optional(UserIdSchema),
        }),
      ]),
      message,
    )

    if (
      !isAllowedSender(sender, browser.runtime.id, popupUrl)
      || sender.tab?.incognito
      || (sender.tab && sender.frameId !== 0)
      || !parsed.success
    ) {
      return
    }

    const target = parsed.output
    const fragment =
      'author' in target
        ? [`#@${target.author}`, target.viewerId].filter(Boolean).join(':')
        : ''

    browser.tabs
      .create({
        url: browser.runtime.getURL(BOOKMARK_LIBRARY_PATH) + fragment,
      })
      .then(() => sendResponse(true))
      .catch(() => sendResponse(false))

    return true
  }

  if (type === BOOKMARK_MESSAGES.bookmarkDownload) {
    if (
      sender.id !== browser.runtime.id
      || sender.url !== browser.runtime.getURL(BOOKMARK_LIBRARY_PATH)
      || sender.frameId !== 0
      || !sender.tab
      || sender.tab.incognito
    ) {
      return
    }

    const parsed = v.safeParse(
      v.strictObject({
        type: v.literal(BOOKMARK_MESSAGES.bookmarkDownload),
        gifDownloadFormat: GifDownloadFormatSchema,
        requests: DownloadRequestsSchema,
        force: v.boolean(),
      }),
      message,
    )

    if (
      !parsed.success
      || parsed.output.requests.some(
        item => item.type === DOWNLOAD_MESSAGES.downloadHls,
      )
    ) {
      return
    }

    const { requests, gifDownloadFormat, force } = parsed.output

    manager
      .enqueueBatch(requests, { gifDownloadFormat, force })
      .then(sendResponse)
      .catch(() => sendResponse([]))

    return true
  }
}
