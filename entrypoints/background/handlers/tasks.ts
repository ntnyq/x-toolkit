import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  FileJobSchema,
  FileTaskMessageSchema,
  GetFileJobRequestSchema,
} from '~/schemas/fileJob/request'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import { HlsTaskMessageSchema } from '~/schemas/replay/queue'
import {
  GetBroadcastReplayRequestSchema,
  GetHlsVideoRequestSchema,
} from '~/schemas/replay/request'
import { HlsVideoIdentitySchema } from '~/schemas/replay/video'
import { isBroadcastId } from '~/utils/video/identity'
import { getGifPageUrl, getImageAccessPageUrl } from '../fileTasks'
import {
  getReplayQueueUrl,
  readCapturedReplay,
  readCapturedVideo,
} from './capture'
import type { DownloadManager, MessageContext } from './context'

/**
 * Check tab ownership before serving file and replay jobs.
 * @param context - Browser message, original sender and response channel.
 * @param manager - Shared serialized download manager.
 * @returns True only when the response channel must remain open.
 */
export function handleTasks(context: MessageContext, manager: DownloadManager) {
  const { type, message, sender, sendResponse } = context
  const replayPageUrl = browser.runtime.getURL('/replay.html')

  if (type === FILE_JOB_MESSAGES.imageAccessGranted) {
    const tabId = sender.tab?.id

    if (
      sender.id !== browser.runtime.id
      || sender.url !== getImageAccessPageUrl()
      || isUndefined(tabId)
      || !v.is(
        v.strictObject({
          type: v.literal(FILE_JOB_MESSAGES.imageAccessGranted),
        }),
        message,
      )
    ) {
      sendResponse({ ok: false, error: 'invalidSender' })

      return
    }

    manager
      .handleImageAccessGranted(tabId)
      .then(ok => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }))

    return true
  }

  const file = v.safeParse(FileTaskMessageSchema, message)

  if (file.success) {
    const tabId = sender.tab?.id

    if (
      sender.id !== browser.runtime.id
      || isUndefined(tabId)
      || sender.url !== getGifPageUrl()
    ) {
      sendResponse({ ok: false, error: 'invalidSender' })

      return
    }

    const task = file.output
    const result =
      task.type === FILE_JOB_MESSAGES.releaseGifPage
        ? manager.bindGifPage(tabId, task.pageId, true)
        : task.type === FILE_JOB_MESSAGES.readyFileTask
          ? manager.markGifReady({
              id: task.id,
              tabId,
              pageId: task.pageId,
              retry: task.retry,
            })
          : manager.updateTask({
              id: task.id,
              tabId,
              update: task.update,
              format: 'gif',
              pageId: task.pageId,
            })

    result
      .then(ok => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }))

    return true
  }

  const task = v.safeParse(HlsTaskMessageSchema, message)

  if (task.success) {
    const tabId = sender.tab?.id
    const id = Number(sender.url?.split('#queue/')[1])

    if (
      sender.id !== browser.runtime.id
      || isUndefined(tabId)
      || !Number.isSafeInteger(id)
      || id >= 0
      || sender.url !== getReplayQueueUrl(id)
    ) {
      sendResponse({ ok: false, error: 'invalidSender' })

      return
    }

    const payload = task.output

    async function handleTask(owner: number) {
      if (payload.type === REPLAY_MESSAGES.updateHlsJob) {
        return {
          ok: await manager.updateTask({
            id,
            tabId: owner,
            update: payload.update,
          }),
        }
      }

      const job = await manager.claimHls({ id, tabId: owner })

      if (!job) {
        return {
          ok: false,
        }
      }

      const video = await (
        job.broadcastId
          ? readCapturedReplay(job.sourceTabId, job.broadcastId)
          : readCapturedVideo(job.sourceTabId, job.request)
      ).catch(() => undefined)

      if (!video) {
        await manager.updateTask({
          id,
          tabId: owner,
          update: {
            state: DOWNLOAD_STATES.interrupted,
            error: 'sourceUnavailable',
          },
        })

        return {
          ok: false,
        }
      }

      return {
        ok: true,
        job: {
          video,
          quality: job.request.quality,
          rendition: job.request.rendition,
          filenameTemplate: job.filenameTemplate,
          directory: job.directory,
          saveAs: job.saveAs,
        },
      }
    }

    handleTask(tabId)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }))

    return true
  }

  if (v.is(GetHlsVideoRequestSchema, message)) {
    const [url, route, extra] = sender.url?.split('#', 3) ?? []
    const [, tabId, postId, index, mediaId] =
      route?.match(/^video\/(\d{1,10})\/(\d+)\/(\d+)\/([\w-]+)$/) ?? []
    const identity = v.safeParse(HlsVideoIdentitySchema, {
      postId,
      mediaIndex: Number(index),
      mediaId,
    })

    if (
      sender.id !== browser.runtime.id
      || url !== replayPageUrl
      || !tabId
      || !isUndefined(extra)
      || !identity.success
    ) {
      sendResponse({ ok: false, error: 'invalidSender' })

      return
    }

    readCapturedVideo(Number(tabId), identity.output)
      .then(video => sendResponse(video ? { ok: true, video } : { ok: false }))
      .catch(() => sendResponse({ ok: false }))

    return true
  }

  if (v.is(GetBroadcastReplayRequestSchema, message)) {
    const [url, route] = sender.url?.split('#', 2) ?? []
    const [, tabId, broadcastId] = route?.match(/^(\d{1,10})\/([\w-]+)$/) ?? []

    if (
      sender.id !== browser.runtime.id
      || url !== replayPageUrl
      || !tabId
      || !isBroadcastId(broadcastId)
    ) {
      sendResponse({ ok: false, error: 'invalidSender' })

      return
    }

    readCapturedReplay(Number(tabId), broadcastId)
      .then(replay =>
        sendResponse(replay ? { ok: true, replay } : { ok: false }),
      )
      .catch(() => sendResponse({ ok: false }))

    return true
  }

  const lookup = v.safeParse(GetFileJobRequestSchema, message)

  if (!lookup.success) {
    return
  }

  const tabId = sender.tab?.id

  if (
    sender.id !== browser.runtime.id
    || sender.url !== getGifPageUrl()
    || isUndefined(tabId)
  ) {
    sendResponse({ ok: false, error: 'invalidSender' })

    return
  }

  const key = `gifJob:${tabId}`

  browser.storage.session
    .get(key)
    .then(async items => {
      const job = v.safeParse(FileJobSchema, items[key])

      if (!job.success) {
        sendResponse({ ok: false })

        return
      }

      await manager.bindGifPage(tabId, lookup.output.pageId)
      sendResponse({ ok: true, job: job.output })
    })
    .catch(() => sendResponse({ ok: false }))

  return true
}
