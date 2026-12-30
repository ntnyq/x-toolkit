import { NotebookPen } from '@lucide/vue'
import * as v from 'valibot'
import { h, render, watch } from 'vue'
import { i18n } from '#i18n'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import {
  PostAuthorsSchema,
  readPostAuthor,
} from '~/features/notes/utils/authors'
import { NoteTargetSchema } from '~/features/notes/utils/model'
import { HOVER_CARDS } from '~/features/relationships/constants/renderer'
import { RelationshipsSchema } from '~/features/relationships/utils/model'
import { findRelationshipTargets } from '~/features/relationships/utils/renderer'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { activeLocale } from '~/utils/language'
import { isQuotedContent, resolveArticlePostId } from './articleMedia'
import { createNoteDialog } from './noteDialog'
import { usePageTheme } from './usePageTheme'
import type { ContentScriptContext } from '#imports'
import type { PostAuthor } from '~/features/notes'
import type { ArchiveProfile } from '~/schemas/archive/model'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { createPageMedia } from './pageMedia'

/**
 * Public profile snapshots already published for relationship indicators.
 */
const ProfilesSchema = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal(CAPTURE_MESSAGES.relationships),
  items: RelationshipsSchema,
})

/**
 * Identity updates may arrive after the last DOM mutation of the current route.
 */
const IdentityChangeSchema = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.picklist([CAPTURE_MESSAGES.profile, CAPTURE_MESSAGES.viewer]),
})

/**
 * Bound both indexes during infinite scrolling without persisting browsing data.
 * @param index - Public identities in this tab.
 * @param key - Post ID or normalized username.
 * @param value - Latest captured identity.
 */
function remember<T>(index: Map<string, T>, key: string, value: T) {
  index.delete(key)
  index.set(key, value)

  // Match the tab memory limit used by relationship indicators.
  if (index.size > 2000) {
    index.delete(index.keys().next().value!)
  }
}

/**
 * Resolve the author independently of duplicate hiding and relationship indicators.
 * @param ctx - Lifetime of the top-level content script.
 * @param getViewer - Fresh navigation identity, unavailable in private windows.
 * @param getProfile - Profile verified against the current URL.
 * @returns Hooks for embedded posts, page scans and extension-only frame messages.
 */
export function createPageNotes(
  ctx: ContentScriptContext,
  getViewer: () => Viewer | undefined,
  getProfile: () => ArchiveProfile | undefined,
) {
  const posts = new Map<string, PostAuthor>()
  const authors = new Map<string, ArchiveProfile>()
  const buttons = new Map<Element, { button: HTMLButtonElement; key: string }>()
  let schedule: (() => void) | undefined
  const dialog = createNoteDialog(getViewer)

  /**
   * Index each embedded or live result by both post ID and screen name.
   * @param item - Validated public author.
   */
  function capture(item: PostAuthor) {
    remember(posts, item.postId, item)
    remember(authors, item.author.toLowerCase(), item)
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    if (v.is(PostAuthorsSchema, event.data)) {
      event.data.items.forEach(capture)
    } else if (v.is(ProfilesSchema, event.data)) {
      for (const { id, handle } of event.data.items) {
        remember(authors, handle.toLowerCase(), { userId: id, author: handle })
      }
    } else if (!v.is(IdentityChangeSchema, event.data)) {
      return
    }

    schedule?.()
  })

  /**
   * Re-read the DOM at click time because X recycles article elements in place.
   * @param root - Timeline article, profile header or hover card.
   * @param viewer - Current account verified against navigation.
   * @returns The public target and a non-link insertion point when identities agree.
   */
  function resolve(root: Element, viewer: Viewer) {
    const article = root.matches('article')
    const card = root.matches(HOVER_CARDS)
    let host: Element | null | undefined
    let handle: string | undefined
    let id = root instanceof HTMLElement ? root.dataset['userId'] : undefined
    let user: ArchiveProfile | undefined

    if (article) {
      host = [
        ...root.querySelectorAll('[data-testid="User-Name"],.x-middot-group'),
      ].find(node => !isQuotedContent(node) && node.closest('article') === root)
      const authorLink = host?.querySelector('a[href^="/"]')
      const path = authorLink?.getAttribute('href')

      handle = path
        ?.match(/^\/(\w{1,30})(?:\/status\/\d+)?\/?$/)?.[1]
        ?.toLowerCase()
      const postId =
        host
          ?.querySelector('a[href*="/status/"]')
          ?.getAttribute('href')
          ?.match(/\/status\/(\d+)/)?.[1] ?? resolveArticlePostId(root)

      user = postId ? posts.get(postId) : undefined

      if (host instanceof HTMLElement) {
        id ??= host.dataset['userId']

        // Post details stack the name and handle. Skip vertical wrappers
        // around the author link so the button stays on the name row.
        if (getComputedStyle(host).flexDirection === 'column') {
          let row = authorLink?.parentElement

          while (
            row
            && row !== host
            && getComputedStyle(row).flexDirection === 'column'
          ) {
            row = row.parentElement
          }

          host = row
        }
      }
    } else if (card) {
      const targets = findRelationshipTargets(root)

      if (!targets) {
        return
      }

      handle = targets.handle

      if (id && targets.id && id !== targets.id) {
        return
      }

      id = targets.id
      host =
        targets.anchor?.closest('a')?.parentElement
        ?? targets.host
        ?? root.querySelector('button[data-testid$="follow"]')?.parentElement
    } else {
      handle = extractProfileHandleFromUrl(location.href)
      user = getProfile()
      const label = [...root.querySelectorAll('span')].find(node =>
        /^@\w+$/.test(node.textContent.trim()),
      )

      if (label && label.textContent.trim().toLowerCase() !== `@${handle}`) {
        return
      }

      if (root.matches('a')) {
        if (root.getAttribute('href')?.toLowerCase() !== `/${handle}/photo`) {
          return
        }

        host = root.parentElement
      } else {
        host = label?.parentElement ?? root
      }
    }

    if (
      !host
      || !handle
      || host.closest('a,button')
      || (!article && !card && !user && !id)
    ) {
      return
    }

    user ??= authors.get(handle)

    if (
      user
      && (user.author.toLowerCase() !== handle || (id && id !== user.userId))
    ) {
      return
    }

    const target = {
      ...viewer,
      author: user?.author ?? handle,
      userId: id ?? user?.userId,
    }

    if (v.is(NoteTargetSchema, target)) {
      return {
        host,
        target,
      }
    }
  }

  /**
   * Reuse the existing batched page observer, including its invalidation cleanup.
   * @param page - Shared page scan and visible article list.
   */
  function mount(
    page: Pick<ReturnType<typeof createPageMedia>, 'observe' | 'scheduleScan'>,
  ) {
    const theme = usePageTheme()

    ctx.addEventListener(window, 'pagehide', dialog.close)
    ctx.addEventListener(window, 'wxt:locationchange', () =>
      page.scheduleScan(),
    )

    schedule = page.scheduleScan
    watch(activeLocale, () => page.scheduleScan())
    page.observe(articles => {
      const viewer = getViewer()

      dialog.reconcile(viewer)

      const seen = new Set<Element>()

      if (viewer) {
        const roots = [...articles, ...document.querySelectorAll(HOVER_CARDS)]
        const profile =
          document.querySelector('[data-testid="UserName"]')
          ?? document.querySelector('main a[href$="/photo"]:has(> .x-avatar)')

        if (profile && !profile.closest(`article,${HOVER_CARDS}`)) {
          roots.push(profile)
        }

        for (const root of roots) {
          const surface = resolve(root, viewer)

          if (!surface) {
            continue
          }

          const { host, target } = surface
          const title = i18n.t('notes.open', [target.author])
          const key = [title, target.viewerId, target.userId].join('/')
          const current = buttons.get(root)

          seen.add(root)

          if (current?.button.parentElement === host && current.key === key) {
            continue
          }

          current?.button.remove()
          const button = document.createElement('button')

          button.type = 'button'
          button.dataset['xtkNote'] = ''
          button.title = title
          button.setAttribute('aria-label', title)
          button.setAttribute('aria-haspopup', 'dialog')
          button.style.cssText =
            'display:inline-flex;align-items:center;justify-content:center;flex:none;align-self:center;vertical-align:middle;cursor:pointer;width:24px;height:24px;margin:-2px 0 -2px 4px;border:none;border-radius:50%;padding:0;color:inherit;background:transparent;opacity:.75'
          button.addEventListener('mouseenter', () => {
            button.style.background = 'rgba(29,155,240,.16)'
          })
          button.addEventListener('mouseleave', () => {
            button.style.background = 'transparent'
          })
          button.addEventListener('click', event => {
            event.preventDefault()
            event.stopPropagation()
            const active = getViewer()
            const next = active && resolve(root, active)

            if (
              event.isTrusted
              && next
              && next.host === button.parentElement
              && next.target.author === target.author
              && next.target.userId === target.userId
              && next.target.viewerId === target.viewerId
            ) {
              dialog.open(next.target, theme.value)
            }
          })
          render(h(NotebookPen, { size: 16 }), button)
          host.append(button)
          buttons.set(root, { button, key })
        }
      }

      for (const [root, { button }] of buttons) {
        if (!seen.has(root)) {
          button.remove()
          buttons.delete(root)
        }
      }
    })
  }

  ctx.onInvalidated(() => {
    dialog.close()

    for (const { button } of buttons.values()) {
      button.remove()
    }

    buttons.clear()
  })

  return {
    mount,
    /**
     * @param tweet - Streamed result found before the first network response.
     */
    captureTweet(tweet: Record<string, unknown>) {
      const item = readPostAuthor(tweet)

      if (item) {
        capture(item)
      }
    },
    handleFrame: dialog.handleFrame,
  }
}
