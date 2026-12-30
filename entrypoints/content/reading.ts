import * as v from 'valibot'
import { shallowReactive, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import {
  changeHistory,
  requestHistory,
} from '~/features/browsing-history/utils/client'
import { isVisible } from '~/features/browsing-history/utils/visibility'
import { READING_DISPLAYS } from '~/features/browsing/constants'
import { getReadingSource } from '~/features/browsing/utils/model'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { PostIdSchema } from '~/schemas/shared/identity'
import { stopExtensionListener } from '~/utils/extension/context'
import {
  closePostMenu,
  findMenuArticle,
  resolveArticlePostId,
} from './articleMedia'
import { canRecord, canTrackReading } from './browsingHistory'
import type { ContentScriptContext } from '#imports'
import type { ReadingPreferences } from '~/features/preferences'
import type { createPageMedia } from './pageMedia'

/**
 * One incarnation of an article in X's virtualized list.
 */
type Row = {
  /**
   * Verified post ID for this incarnation.
   */
  id: string
  /**
   * Undefined until the first account lookup completes.
   */
  read?: boolean
  /**
   * Keep the current appearance until the post leaves the viewport.
   */
  deferred: boolean
  /**
   * Continuous dwell timeout for the current foreground visit.
   */
  timer?: number
  /**
   * Extension-owned badge or expand button.
   */
  control?: HTMLElement
  /**
   * Manual expansion lasts through this exposure.
   */
  expanded?: boolean
}

/**
 * Keep newly read posts unchanged until their next exposure.
 * @param ctx - Content script lifetime.
 * @param page - Shared article scans.
 * @param getViewer - Account cross-checked against the current navigation.
 * @param preferences - Reading preferences shared by all page observers.
 * @returns Controls shown in the floating panel on supported routes.
 */
export function observeReading(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  getViewer: () => string | undefined,
  preferences: ReadingPreferences['preferences'],
) {
  const isActive = shallowRef(false)
  const isRevealed = shallowRef(false)
  const hasError = shallowRef(false)
  // Expose only resolved state to the bar, keeping dwell timers outside Vue.
  const readByArticle = shallowReactive(new Map<Element, boolean>())
  const rows = new Map<Element, Row>()
  let account = ''
  let route = ''
  let menuTarget: Element | null = null
  let menuItem: HTMLElement | undefined
  let frame = 0
  let style: HTMLStyleElement | undefined
  const request = () =>
    ({
      type: HISTORY_MESSAGES.activity,
      viewerId: account,
    }) as const
  const current = () =>
    isActive.value && account === getViewer() && route === location.href

  function reset(node: Element, row: Row) {
    window.clearTimeout(row.timer)
    row.control?.remove()
    delete (node as HTMLElement).dataset['xtkRead']
    rows.delete(node)
    readByArticle.delete(node)
  }

  function clear() {
    for (const [node, row] of rows) {
      reset(node, row)
    }

    menuItem?.remove()
    menuTarget = null
    isRevealed.value = false
    isActive.value = false
  }

  function render(node: Element, row: Row) {
    if (row.read !== undefined) {
      readByArticle.set(node, row.read)
    }

    const mode =
      row.read
      && !row.deferred
      && !isRevealed.value
      && !row.expanded
      && !(node as HTMLElement).dataset['xtkRevealed']
      && (node as HTMLElement).dataset['xtkDuplicate'] !== 'expanded'
        ? preferences.value.display
        : undefined

    if (
      (node as HTMLElement).dataset['xtkRead'] === mode
      && (!row.control || row.control.isConnected)
    ) {
      return
    }

    row.control?.remove()
    row.control = undefined

    if (!mode) {
      delete (node as HTMLElement).dataset['xtkRead']

      return
    }

    const article = node as HTMLElement

    article.dataset['xtkRead'] = mode

    if (mode === READING_DISPLAYS.dim) {
      return
    }

    const badge = document.createElement(
      mode === READING_DISPLAYS.badge ? 'span' : 'button',
    )

    badge.className = 'xtk-read-label'
    badge.textContent = `✓ ${i18n.t('reading.badge')}`

    if (mode === READING_DISPLAYS.collapse) {
      const author = node
        .querySelector<HTMLAnchorElement>('a[href*="/status/"]')
        ?.pathname.split('/')[1]
      const time = node.querySelector('time')?.textContent

      badge.textContent = [
        badge.textContent,
        author ? `@${author}` : '',
        time,
        `${i18n.t('reading.expand')} ▾`,
      ]
        .filter(Boolean)
        .join(' · ')
      badge.addEventListener('click', event => {
        event.preventDefault()
        event.stopPropagation()
        row.expanded = true
        render(node, row)
      })
      node.prepend(badge)
    } else {
      ;(node.querySelector('[data-testid="User-Name"]') ?? node).append(badge)
    }

    row.control = badge
  }

  async function change(
    action:
      | typeof ACTIVITY_ACTIONS.mark
      | typeof ACTIVITY_ACTIONS.unmark
      | typeof ACTIVITY_ACTIONS.clearRead,
    ids: string[],
    defer = false,
  ) {
    if (!current()) {
      return
    }

    const viewer = account
    const initialRoute = route
    const context = request()

    hasError.value = false

    try {
      if (action === ACTIVITY_ACTIONS.clearRead) {
        await changeHistory({ ...request(), operation: { action } })
      } else {
        for (let i = 0; i < ids.length; i += 500) {
          if (!current() || viewer !== account || initialRoute !== route) {
            return
          }

          await changeHistory({
            ...context,
            operation: { action, ids: ids.slice(i, i + 500) },
          })
        }
      }

      if (!current() || viewer !== account || initialRoute !== route) {
        return
      }

      for (const [node, row] of rows) {
        if (action !== ACTIVITY_ACTIONS.clearRead && !ids.includes(row.id)) {
          continue
        }

        window.clearTimeout(row.timer)
        row.timer = undefined
        row.read = action === ACTIVITY_ACTIONS.mark
        // A clear or explicit unread also suppresses re-credit until the row leaves.
        row.deferred =
          (defer || !row.read)
          && isVisible(
            node.getBoundingClientRect(),
            innerHeight,
            innerWidth,
            true,
          )
        row.expanded = false
        render(node, row)
      }
    } catch {
      hasError.value = true
    }
  }

  function check(node: Element, row: Row) {
    // The modal interrupts dwell without ending the underlying exposure.
    if (document.documentElement?.hasAttribute('data-xtk-reading')) {
      window.clearTimeout(row.timer)
      row.timer = undefined

      return
    }

    const rect = node.getBoundingClientRect()

    if (!isVisible(rect, innerHeight, innerWidth, true)) {
      row.deferred = false
      row.expanded = false
      render(node, row)
    }

    if (
      row.read !== false
      || row.deferred
      || !document.hasFocus()
      || document.visibilityState !== 'visible'
      || !isVisible(rect, innerHeight, innerWidth)
    ) {
      window.clearTimeout(row.timer)
      row.timer = undefined

      return
    }

    row.timer ??= window.setTimeout(() => {
      row.timer = undefined

      if (
        rows.get(node) === row
        && !row.deferred
        && row.read === false
        && current()
        && canRecord(node)
        && document.hasFocus()
        && document.visibilityState === 'visible'
        && isVisible(node.getBoundingClientRect(), innerHeight, innerWidth)
        && resolveArticlePostId(node, page.snapshot.value.currentPostId)
          === row.id
      ) {
        change(ACTIVITY_ACTIONS.mark, [row.id], true)
      }
    }, preferences.value.dwell * 1000)
  }

  function refresh() {
    if (!current()) {
      return
    }

    for (const [node, row] of rows) {
      check(node, row)
    }
  }

  function scan(nodes: Element[]) {
    const prefs = preferences.value
    const source = getReadingSource(location.href)
    const viewer = source && prefs[source] ? getViewer() : undefined

    if (!viewer || account !== viewer || route !== location.href) {
      clear()

      if (!viewer) {
        return
      }

      account = viewer
      route = location.href
    }

    isActive.value = true
    const mounted = new Set(nodes)

    for (const [node, row] of rows) {
      if (
        !mounted.has(node)
        || !canTrackReading(node)
        || resolveArticlePostId(node, page.snapshot.value.currentPostId)
          !== row.id
      ) {
        reset(node, row)
      }
    }

    const pending = new Map<Element, Row>()

    for (const node of nodes) {
      if (rows.has(node) || !canTrackReading(node)) {
        continue
      }

      const id = resolveArticlePostId(node, page.snapshot.value.currentPostId)

      if (!id) {
        continue
      }

      const row = { id, deferred: false }

      rows.set(node, row)
      pending.set(node, row)
    }

    const ids = [...new Set([...pending.values()].map(row => row.id))]

    for (let i = 0; i < ids.length; i += 500) {
      const batch = ids.slice(i, i + 500)

      requestHistory(
        {
          ...request(),
          operation: { action: ACTIVITY_ACTIONS.lookup, ids: batch },
        },
        v.array(PostIdSchema),
      )
        .then(read => {
          if (!current()) {
            return
          }

          for (const [node, row] of pending) {
            if (
              !batch.includes(row.id)
              || rows.get(node) !== row
              || row.read !== undefined
            ) {
              continue
            }

            row.read = read.includes(row.id)
            render(node, row)
            check(node, row)
          }
        })
        .catch(() => {
          for (const [node, row] of pending) {
            if (rows.get(node) === row && batch.includes(row.id)) {
              reset(node, row)
            }
          }
        })
    }

    if (menuTarget) {
      const target = menuTarget
      const row = rows.get(target)
      const menu = document.querySelector('[role="menu"]')

      if (row && menu && !menuItem?.isConnected) {
        const item = document.createElement('button')

        item.className = 'xtk-read-label'
        item.setAttribute('role', 'menuitem')
        const action = row.read
          ? ACTIVITY_ACTIONS.unmark
          : ACTIVITY_ACTIONS.mark

        item.textContent = i18n.t(
          action === ACTIVITY_ACTIONS.unmark
            ? 'reading.unmark'
            : 'reading.mark',
        )
        item.addEventListener('click', event => {
          event.stopPropagation()

          if (
            event.isTrusted
            && rows.get(target) === row
            && resolveArticlePostId(target, page.snapshot.value.currentPostId)
              === row.id
          ) {
            change(action, [row.id])
          }

          closePostMenu(item)
        })
        menu.append(item)
        menuItem = item
        menuTarget = null
      }
    }

    for (const [node, row] of rows) {
      render(node, row)
    }

    refresh()
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (
      area === 'local'
      && v.is(
        v.object({ viewerId: v.literal(account) }),
        changes['readingCleared']?.newValue,
      )
    ) {
      for (const [node, row] of rows) {
        row.read = false
        row.deferred = true
        render(node, row)
        check(node, row)
      }
    }
  }

  browser.storage.onChanged.addListener(changed)
  ctx.onInvalidated(() =>
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    ),
  )
  watch(
    () => {
      const p = preferences.value

      return (
        p.enabled
        && [
          p.display,
          p.dwell,
          p.days,
          p.home,
          p.lists,
          p.search,
          p.profile,
          p.bookmarks,
          p.detail,
        ].join(':')
      )
    },
    (key, _, cleanup) => {
      if (!key) {
        return
      }

      style = document.createElement('style')
      style.textContent = `
    article[data-xtk-read="dim"]:not(:hover):not(:focus-within){opacity:.6}
    article[data-xtk-read="collapse"]>:not(.xtk-read-label){display:none!important}
    .xtk-read-label{color:inherit;background:none;border:0;font:500 13px system-ui;padding:0 6px;white-space:nowrap}
    button.xtk-read-label{padding:14px;cursor:pointer;text-align:start;max-width:100%;overflow:hidden;text-overflow:ellipsis}
    button.xtk-read-label:hover{background:rgba(128,128,128,.15)}`
      document.head.append(style)
      const stop = page.observe(scan)

      cleanup(() => {
        stop()
        clear()
        style?.remove()
      })
    },
    { immediate: true },
  )
  ctx.addEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (
        isActive.value
        && event.isTrusted
        && event.target instanceof Element
      ) {
        menuTarget = findMenuArticle(event.target)
      }
    },
    { capture: true },
  )
  ctx.addEventListener(
    window,
    'scroll',
    () => {
      if (isActive.value && !frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          refresh()
        })
      }
    },
    { passive: true },
  )
  ctx.addEventListener(window, 'resize', refresh)
  ctx.addEventListener(window, 'blur', () => {
    for (const row of rows.values()) {
      window.clearTimeout(row.timer)
      row.timer = undefined
    }
  })
  ctx.addEventListener(window, 'focus', () => {
    if (preferences.value.enabled) {
      page.scan()
    }
  })
  ctx.addEventListener(document, 'visibilitychange', refresh)
  ctx.addEventListener(window, 'wxt:locationchange', () => {
    if (preferences.value.enabled) {
      page.scan()
    }
  })
  ctx.onInvalidated(() => {
    if (frame) {
      cancelAnimationFrame(frame)
    }
  })

  return {
    /**
     * Resolved read states for mounted articles in the active account.
     */
    readByArticle,
    /**
     * Toggle the current account's record after validating the virtualized row.
     * @param node - Article owning the control.
     * @param id - Expected post ID.
     * @param event - User activation.
     */
    toggleRead(
      node: Element,
      id: string,
      event: Pick<MouseEvent, 'isTrusted'>,
    ) {
      const row = rows.get(node)

      if (
        event.isTrusted
        && !ctx.isInvalid
        && current()
        && node.isConnected
        && row?.id === id
        && row.read !== undefined
        && resolveArticlePostId(node, page.snapshot.value.currentPostId) === id
      ) {
        return change(
          row.read ? ACTIVITY_ACTIONS.unmark : ACTIVITY_ACTIONS.mark,
          [id],
        )
      }
    },
    isActive,
    isRevealed,
    hasError,
    /**
     * Exclude detached or recycled articles while a modal holds the scan.
     * @returns Unique post IDs still mounted for the active viewer.
     */
    getLoadedIds() {
      if (!current()) {
        return []
      }

      const ids = new Set<string>()

      for (const [node, row] of rows) {
        if (
          node.isConnected
          && resolveArticlePostId(node, page.snapshot.value.currentPostId)
            === row.id
        ) {
          ids.add(row.id)
        }
      }

      return [...ids]
    },
    /**
     * Apply the command's verified selection or the floating panel's current rows.
     * @param ids - Post IDs captured when the command was executed.
     * @returns Completion of all per-account writes.
     */
    mark(ids: string[] = [...new Set([...rows.values()].map(row => row.id))]) {
      return change(ACTIVITY_ACTIONS.mark, ids)
    },
    toggle() {
      isRevealed.value = !isRevealed.value

      for (const [node, row] of rows) {
        render(node, row)
      }
    },
    clear: () => change(ACTIVITY_ACTIONS.clearRead, []),
  }
}
