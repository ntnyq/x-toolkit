import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { PageSchema } from '~/schemas/bookmarks/model'
import { BOOKMARK_FRAGMENT } from '../constants'
import { parseBookmarkTimeline } from './capture'
import { getBookmarkPath, isBookmarkPath } from './routes'
import type { ContentScriptContext } from '#imports'
import type { Page, PollSchema } from '~/schemas/bookmarks/model'
import type { Viewer } from '~/schemas/browsing-history/model'

/**
 * Wait for the selected History tab before consuming a response or scrolling.
 * @returns An explicit native empty state, an active list or a pending tab.
 */
function readBookmarkState() {
  const column = document.querySelector('[data-testid="primaryColumn"]')

  if (
    location.pathname === '/i/history'
    && !column?.querySelector(
      'a[role="tab"][aria-selected="true"][href="/i/history"]',
    )
  ) {
    return 'pending'
  }

  const empty = column?.querySelector('[data-testid="emptyState"]')

  if (
    empty?.querySelector('[data-testid="empty_state_header_text"]')
    && empty.querySelector('[data-testid="empty_state_body_text"]')
    && !empty.querySelector('button, [role="button"]')
    && !column?.querySelector(
      'article, [role="alert"], [role="progressbar"], [aria-busy="true"], [data-testid="retry"]',
    )
  ) {
    return 'empty'
  }

  return 'active'
}

/**
 * Keep first-page evidence in the isolated document until the account is verified.
 */
export function observeBookmarks(ctx: ContentScriptContext) {
  if (
    globalThis.location?.origin !== 'https://x.com'
    || !location.hash.startsWith(BOOKMARK_FRAGMENT)
    || window.top !== window
    || browser.extension?.inIncognitoContext
  ) {
    return
  }

  const href = location.href
  const documentId = crypto.randomUUID()
  const pages: { page: Page; viewerId?: string }[] = []
  let hasFailed = false
  let owner: string | undefined
  const list = isBookmarkPath(location.pathname)

  if (list) {
    const BookmarkPageSchema = v.object({
      channel: v.literal(MEDIA_CAPTURE_CHANNEL),
      type: v.literal(BOOKMARK_MESSAGES.bookmarkPage),
      page: v.optional(PageSchema),
      viewerId: v.optional(v.string()),
    })

    ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
      if (
        event.origin !== location.origin
        || event.source !== window
        || href !== location.href
      ) {
        return
      }

      const result = v.safeParse(BookmarkPageSchema, event.data)

      if (!result.success) {
        return
      }

      const { page, viewerId } = result.output

      // Stop instead of dropping pages when the library tab is suspended.
      if (!page || pages.length >= 5) {
        hasFailed = true
      } else {
        pages.push({ page, viewerId })
      }
    })
  }

  return {
    capture(payload: unknown) {
      if (!list || pages.length || location.href !== href) {
        return
      }

      // Embedded timeline data belongs to the initial document and has no request cursor.
      const page = parseBookmarkTimeline(payload)

      if (page) {
        pages.push({ page })
      }
    },
    read(request: v.InferOutput<typeof PollSchema>, viewer?: Viewer) {
      if (
        href !== location.href
        || location.hash !== BOOKMARK_FRAGMENT + request.run
        || location.pathname !== request.path
      ) {
        return
      }

      if (request.type === BOOKMARK_MESSAGES.checkBookmarks) {
        return documentId
      }

      if (!viewer) {
        if (owner) {
          hasFailed = true
        }

        return
      }

      owner ??= viewer.viewerId

      if (
        viewer.viewerId !== owner
        || (request.viewerId && viewer.viewerId !== request.viewerId)
      ) {
        hasFailed = true
      }

      const isVisible = !document.hidden && document.hasFocus()
      // A paused scan may verify the document and account without consuming its queue.
      const state =
        request.type === BOOKMARK_MESSAGES.readBookmarks && list && isVisible
          ? readBookmarkState()
          : 'pending'
      const item = !hasFailed && state !== 'pending' ? pages[0] : undefined

      if (item?.viewerId && item.viewerId !== viewer.viewerId) {
        hasFailed = true
      }

      let page = item?.page

      if (page && !hasFailed) {
        // A missing cursor or an empty DOM alone cannot complete a scan.
        if (
          !page.end
          && !page.next
          && !page.cursor
          && !page.posts.length
          && !page.skipped
        ) {
          page =
            !request.scroll && state === 'empty'
              ? { ...page, end: true }
              : undefined
        }

        if (page) {
          pages.shift()
        }
      }

      if (state === 'active' && request.scroll && !item && !hasFailed) {
        window.scrollBy(0, Math.ceil(innerHeight * 0.85))
      }

      return {
        documentId,
        viewer,
        visible: isVisible,
        failed: hasFailed,
        page: hasFailed ? undefined : page,
        path: request.path === '/home' ? getBookmarkPath() : undefined,
      }
    },
  }
}
