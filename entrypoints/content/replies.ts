import { shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { createKeywordMatcher } from '~/features/browsing/keywords'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import {
  findPostBody,
  POST_BODY_SELECTOR,
  resolveArticlePostId,
} from './articleMedia'
import { isTimelineArticle } from './browsingHistory'
import { readBody } from './duplicates'
import type { ContentScriptContext } from '#imports'
import type { TimelineIdentity } from '~/features/browsing/duplicates'
import type { useReadingPreferences } from '~/features/preferences/composables/useReadingPreferences'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { createPageMedia } from './pageMedia'

/**
 * Follow only known reply edges, excluding ancestors and recommendations.
 * @param id - Candidate article ID.
 * @param root - Post selected in the URL.
 * @param identities - Recent public reply relationships.
 * @returns Whether the candidate descends from the selected post.
 */
function isReply(
  id: string,
  root: string,
  identities: Map<string, TimelineIdentity>,
) {
  const visited = new Set<string>()
  let parent = identities.get(id)?.parent

  while (parent && !visited.has(parent)) {
    if (parent === root) {
      return true
    }

    visited.add(parent)
    parent = identities.get(parent)?.parent
  }

  return false
}

/**
 * Fold matching replies and offer a selection shortcut within verified reply bodies.
 * @param ctx - Content script lifetime.
 * @param page - Shared article subscription.
 * @param viewer - Current signed-in account.
 * @param identities - Public metadata captured from detail responses.
 * @param settings - Local configuration shared with the options page.
 * @returns Panel controls and the current selection draft.
 */
export function observeReplies(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  viewer: () => Viewer | undefined,
  identities: Map<string, TimelineIdentity>,
  settings: ReturnType<typeof useReadingPreferences>,
) {
  const count = shallowRef(0)
  const selection = shallowRef('')
  const isRevealed = shallowRef(false)
  const bodies = new Set<Element>()
  const rows = new Map<
    HTMLElement,
    { id: string; keyword: string; button?: HTMLButtonElement }
  >()
  const expanded = new Set<string>()
  let route = ''

  function reset(node: HTMLElement) {
    rows.get(node)?.button?.remove()
    delete node.dataset['xtkReply']
    delete node.dataset['xtkRevealed']
    rows.delete(node)
  }

  function clear() {
    for (const node of rows.keys()) {
      reset(node)
    }

    expanded.clear()
    bodies.clear()
    count.value = 0
    selection.value = ''
    isRevealed.value = false
  }

  ctx.addEventListener(document, 'mouseup', (event: MouseEvent) => {
    if (
      !bodies.size
      || event.button !== 0
      || (event.target as Element)?.closest?.('x-toolkit')
    ) {
      return
    }

    const range = window.getSelection()
    const body = range?.anchorNode?.parentElement?.closest(POST_BODY_SELECTOR)

    if (range && body && bodies.has(body) && body.contains(range.focusNode)) {
      const text = range.toString().trim()

      if (text && text.length <= 128) {
        selection.value = text
      }
    }
  })
  watch(
    () =>
      settings.preferences.value.replies
        ? JSON.stringify(settings.preferences.value.filter)
        : '',
    (key, _, cleanup) => {
      if (!key) {
        return
      }

      const filter = settings.preferences.value.filter
      const match = createKeywordMatcher(filter)
      // Unrelated timeline mutations should not repeat segmentation and up
      // to 500 rule checks on every unchanged reply.
      const matches = new WeakMap<
        Element,
        {
          item: TimelineIdentity
          text?: string
          rule: ReturnType<typeof match>
        }
      >()
      const allow = new Set(filter.allow.map(handle => handle.toLowerCase()))
      const style = document.createElement('style')

      style.textContent = `
 article[data-xtk-reply]>:not(.xtk-reply){display:none!important}
 article[data-xtk-reply]>.xtk-reply{display:block!important;color:inherit;background:none;border:0;cursor:pointer;font:500 13px system-ui;text-align:start;padding:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;box-sizing:border-box}
 article>.xtk-reply:hover{background:rgba(128,128,128,.15)}`
      document.head.append(style)
      const stop = page.observe(nodes => {
        const root = extractPostIdFromUrl(location.href)
        const account = root && viewer()
        const next = account ? `${account.viewerId}:${root}` : ''

        if (route !== next) {
          clear()
          route = next
        }

        if (!root || !account) {
          return
        }

        const author = identities.get(root)?.author?.toLowerCase()
        const active = new Set<HTMLElement>()

        bodies.clear()

        for (const article of nodes) {
          const node = article as HTMLElement

          if (
            node.closest('[data-testid="sidebarColumn"],[role="dialog"]')
            || !isTimelineArticle(node)
          ) {
            continue
          }

          const id = resolveArticlePostId(node)

          if (!id || id === root || !isReply(id, root, identities)) {
            continue
          }

          const item = identities.get(id)!
          const handle = item.author?.toLowerCase()

          if (
            !handle
            || handle === account.handle.toLowerCase()
            || allow.has(handle)
            || (filter.keepAuthor && (!author || author === handle))
          ) {
            continue
          }

          const body = findPostBody(node)

          if (body) {
            bodies.add(body)
          }

          const text = body ? readBody(body) : undefined
          let cached = matches.get(node)

          if (cached?.item !== item || cached.text !== text) {
            const rule = match({
              text,
              name: item.name,
              bio: item.bio,
              handle: item.author,
            })

            cached = { item, text, rule }
            matches.set(node, cached)
          }

          const { rule } = cached

          if (!rule) {
            continue
          }

          active.add(node)
          const show = isRevealed.value || expanded.has(id)
          const old = rows.get(node)

          if (
            old?.id === id
            && old.keyword === rule.keyword
            && Boolean(old.button) !== show
          ) {
            if (old.button && old.button.parentElement !== node) {
              node.prepend(old.button)
            }

            continue
          }

          reset(node)

          if (show) {
            node.dataset['xtkRevealed'] = 'true'
            rows.set(node, { id, keyword: rule.keyword })
            continue
          }

          const button = document.createElement('button')

          button.className = 'xtk-reply'
          button.type = 'button'
          // Keep the matched keyword out of the page's light DOM.
          const label = document.createElement('span')

          label.textContent = `${i18n.t('keywords.matched', [rule.keyword])} · ${i18n.t('reading.expand')} ▾`
          const host = document.createElement('span')

          host.attachShadow({ mode: 'closed' }).append(label)
          button.append(host)
          button.addEventListener('click', event => {
            event.preventDefault()
            event.stopPropagation()

            if (rows.get(node)?.button !== button) {
              return
            }

            expanded.add(id)
            page.scan()
          })
          rows.set(node, { id, keyword: rule.keyword, button })
          node.dataset['xtkReply'] = 'collapsed'
          node.prepend(button)
        }

        for (const node of rows.keys()) {
          if (!active.has(node)) {
            reset(node)
          }
        }

        count.value = active.size
      })

      cleanup(() => {
        stop()
        clear()
        style.remove()

        if (!ctx.isInvalid) {
          page.scan()
        }
      })
    },
    { immediate: true },
  )

  return {
    count,
    selection,
    isRevealed,
    settings,
    dismiss() {
      selection.value = ''
    },
    toggle() {
      isRevealed.value = !isRevealed.value
      expanded.clear()
      page.scan()
    },
  }
}
