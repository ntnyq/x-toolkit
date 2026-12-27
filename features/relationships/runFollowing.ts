import * as v from 'valibot'
import { browser } from '#imports'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import {
  createFollowingScan,
  EvidenceSchema,
  SYNC_FRAGMENT,
  TotalSchema,
} from './following'

/**
 * Reject malformed tab replies before using any handle for navigation.
 */
const ReplySchema = v.object({
  viewer: ViewerSchema,
  total: v.optional(TotalSchema),
  page: v.optional(EvidenceSchema),
})

/**
 * Drive a dedicated X tab through identity, profile and native list pagination.
 * @param signal - Cancellation from settings or component teardown.
 * @param onProgress - Verified unique count and profile total.
 * @returns A complete snapshot ready for atomic replacement.
 */
export async function runFollowing(
  signal: AbortSignal,
  onProgress: (count: number, total: number) => void,
) {
  let path = '/home'
  const getUrl = () => `https://x.com${path}${SYNC_FRAGMENT}`
  const tab = await browser.tabs.create({ url: getUrl(), active: true })

  if (tab.id === undefined) {
    throw new Error('Missing tab')
  }

  const id = tab.id
  // Allow one minute without progress for each navigation or native page.
  let deadline = Date.now() + 60000
  let viewer: v.InferOutput<typeof ViewerSchema> | undefined
  let scan: ReturnType<typeof createFollowingScan> | undefined
  let total = 0

  try {
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 500))
      signal.throwIfAborted()
      const current = await browser.tabs.get(id)

      if (
        current.url
        && current.url !== getUrl()
        && current.status === 'complete'
      ) {
        throw new Error('Left sync tab')
      }

      const reply = await browser.tabs
        .sendMessage(id, { type: 'read-following', path })
        .catch(() => null)

      signal.throwIfAborted()

      if (!reply) {
        continue
      }

      const data = v.parse(ReplySchema, reply)

      if (
        viewer
        && (viewer.viewerId !== data.viewer.viewerId
          || viewer.handle !== data.viewer.handle)
      ) {
        throw new Error('Viewer changed')
      }

      if (!viewer) {
        viewer = data.viewer
        path = `/${viewer.handle}`
      } else if (scan === undefined) {
        if (data.total === undefined) {
          continue
        }

        total = data.total
        onProgress(0, total)

        if (!total) {
          return {
            ...viewer,
            members: [],
            at: Date.now(),
          }
        }

        scan = createFollowingScan(viewer.viewerId, total)
        path += '/following'
      } else {
        if (!data.page) {
          continue
        }

        const result = scan(data.page)

        onProgress(result.count, total)

        if (result.complete) {
          return {
            ...viewer,
            members: result.complete,
            at: Date.now(),
          }
        }

        deadline = Date.now() + 60000
        continue
      }

      await browser.tabs.update(id, { url: getUrl() })
      deadline = Date.now() + 60000
    }

    throw new Error('Following sync timeout')
  } finally {
    // Leave the tab alone if the user navigated elsewhere.
    const current = await browser.tabs
      .sendMessage(id, { type: 'check-following', path })
      .catch(() => false)

    if (current === true) {
      await browser.tabs.remove(id).catch(() => {})
    }
  }
}
