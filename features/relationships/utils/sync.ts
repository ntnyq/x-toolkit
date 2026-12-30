import * as v from 'valibot'
import { shallowRef, watch } from 'vue'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { readViewer } from '~/features/browsing-history/utils/viewer'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { PostIdSchema } from '~/schemas/shared/identity'
import { stopExtensionListener } from '~/utils/extension/context'
import { activeLocale } from '~/utils/language'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { ROOTS } from '../constants/renderer'
import { ACTION_GRACE_MS, MAX_AGE_MS } from '../constants/sync'
import { createRelationshipFilter } from './filter'
import { getListKey } from './list'
import {
  expireRelationship,
  extractRelationships,
  mergeRelationship,
  RelationshipsSchema,
} from './model'
import {
  createRelationshipRenderer,
  findRelationshipRoot,
  readFollowButton,
} from './renderer'
import { readRelationships } from './storage'
import type { ContentScriptContext } from '#imports'
import type { ReadingPreferences } from '~/features/preferences'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { Relationship } from './model'

/**
 * Only the existing same-window capture bridge can submit observations.
 */
const CaptureSchema = v.variant('type', [
  v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal(CAPTURE_MESSAGES.viewer),
    viewer: ViewerSchema,
  }),
  v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal(CAPTURE_MESSAGES.relationships),
    viewerId: v.optional(PostIdSchema),
    items: RelationshipsSchema,
  }),
])

/**
 * Reconcile local, restored and live observations against the current navigation.
 * @param ctx - Content script lifetime.
 * @param settings - Independent switches shared with the options page.
 * @returns A receiver for streamed initial GraphQL data.
 */
export function observeRelationships(
  ctx: ContentScriptContext,
  settings: ReadingPreferences,
) {
  const startedAt = Date.now()
  const renderer = createRelationshipRenderer()
  const users = new Map<string, Relationship>()
  // Local hints must not leak into persisted records or extend field lifetimes.
  const hints = new Map<string, { following: boolean; at: number }>()
  const byHandle = new Map<string, Relationship>()
  const filter = createRelationshipFilter(ctx, byHandle)
  const route = shallowRef(getListKey(new URL(location.href)))
  const pending: Array<{ item: Relationship; viewerId?: string }> = []
  let identity: Viewer | undefined
  let account = ''
  let isEnabled = false
  let isStopped = false
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('xtk-relationships')
      : undefined

  let generation = 0
  let hasSwitched = false
  let previousAccount = ''
  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  /**
   * Keep the toolbar scoped to dedicated account lists and a verified viewer.
   */
  function refreshFilter() {
    filter.schedule(
      account && settings.preferences.value.relationshipFilter
        ? route.value
        : '',
    )
  }

  /**
   * Track width changes caused by sidebars and font scaling without window resize events.
   */
  const sizes = new ResizeObserver(entries => {
    if (!account || isStopped) {
      return
    }

    for (const { target } of entries) {
      if (target.isConnected) {
        renderer.render(target, byHandle, settings.preferences.value)
      }
    }
  })

  /**
   * Stop observing removed rows before releasing their user index.
   * @param all - Reset the current account completely.
   */
  function prune(all = false) {
    for (const root of renderer.handles.keys()) {
      if (all || !root.isConnected) {
        sizes.unobserve(root)
      }
    }

    renderer.prune(all)
  }

  /**
   * Discover author surfaces on startup, navigation and layout changes only.
   */
  function refresh() {
    if (!isEnabled || !account || isStopped) {
      return
    }

    refreshFilter()
    prune()

    for (const root of document.querySelectorAll(ROOTS)) {
      renderer.render(root, byHandle, settings.preferences.value)

      if (renderer.handles.has(root)) {
        sizes.observe(root)
      }
    }
  }

  /**
   * Merge data by ID, then update only rows matching changed handles.
   * @param items - Viewer-scoped observations, or an empty list for expiry.
   */
  function merge(items: Relationship[]) {
    const changed = new Set<string>()

    for (const item of items) {
      if (item.id === account) {
        continue
      }

      const old = users.get(item.id)
      const updated = mergeRelationship(old, item)

      if (old && old.handle !== updated.handle) {
        changed.add(old.handle.toLowerCase())
      }

      users.delete(item.id)
      users.set(item.id, updated)
    }

    // Bound tab memory during infinite scroll.
    while (users.size > 2000) {
      const oldest = users.values().next().value!

      changed.add(oldest.handle.toLowerCase())
      users.delete(oldest.id)
      hints.delete(oldest.id)
    }

    const now = Date.now()
    let expires = Infinity
    const latest = new Map<string, Relationship>()

    for (const [id, item] of users) {
      const live = expireRelationship(item, now)

      if (!live) {
        users.delete(id)
        hints.delete(id)
        continue
      }

      users.set(id, live)
      const handle = live.handle.toLowerCase()
      const hint = hints.get(id)

      if (
        hint
        && (live.following === undefined
          || (live.followingAt ?? live.at) >= hint.at)
      ) {
        hints.delete(id)
      }

      if ((latest.get(handle)?.at ?? 0) <= live.at) {
        latest.set(
          handle,
          hint && hints.has(id) ? { ...live, following: hint.following } : live,
        )
      }

      expires = Math.min(
        expires,
        live.followingAt ?? live.at,
        live.followedByAt ?? live.at,
        live.followersAt ?? live.at,
      )
    }

    clearTimeout(expiryTimer)

    if (Number.isFinite(expires)) {
      expiryTimer = setTimeout(
        () => merge([]),
        Math.max(1, expires + MAX_AGE_MS - now),
      )
    }

    for (const handle of byHandle.keys()) {
      if (!latest.has(handle)) {
        byHandle.delete(handle)
        changed.add(handle)
      }
    }

    for (const [handle, item] of latest) {
      const old = byHandle.get(handle)

      byHandle.set(handle, item)

      if (
        old?.id !== item.id
        || old.followers !== item.followers
        || old.following !== item.following
        || old.followedBy !== item.followedBy
      ) {
        changed.add(handle)
      }
    }

    if (changed.size) {
      refreshFilter()
    }

    for (const handle of changed) {
      for (const root of [...(renderer.rootsByHandle.get(handle) ?? [])]) {
        if (root.isConnected) {
          renderer.render(root, byHandle, settings.preferences.value)
        }
      }
    }
  }

  /**
   * Ignore reads completed after switching accounts, including A to B to A.
   */
  async function restore() {
    const version = generation

    // A broadcast or pageshow can arrive before WXT notices an extension reload.
    if (
      !account
      || isStopped
      || ctx.isInvalid
      || browser.extension?.inIncognitoContext
    ) {
      return
    }

    const data = await browser.storage.local
      .get('relationships')
      .catch(() => null)

    if (!data || version !== generation || isStopped || ctx.isInvalid) {
      return
    }

    merge(readRelationships(data['relationships'], account))
  }

  /**
   * Storage notifications also reach tabs on other supported origins.
   */
  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    const change = changes['relationships']

    if (
      !account
      || isStopped
      || area !== 'local'
      || !change
      || browser.extension?.inIncognitoContext
    ) {
      return
    }

    const records = readRelationships(change.newValue, account)

    const updates = records.filter(item => {
      const old = users.get(item.id)

      return (
        !old
        || item.at > old.at
        || item.actionAt !== old.actionAt
        || item.following !== old.following
        || item.followedBy !== old.followedBy
        || item.followers !== old.followers
        || item.followingAt !== old.followingAt
        || item.followedByAt !== old.followedByAt
        || item.followersAt !== old.followersAt
      )
    })

    if (updates.length) {
      merge(updates)
    }
  }

  browser.storage.onChanged.addListener(changed)

  /**
   * Buffer early observations until navigation confirms the account.
   * @param items - Captured snapshots or native operation results.
   * @param viewerId - Account at request time, when already known.
   */
  function capture(items: Relationship[], viewerId?: string) {
    if (
      isStopped
      || ctx.isInvalid
      || !items.length
      || (hasSwitched && !viewerId)
      || (viewerId && identity && viewerId !== identity.viewerId)
    ) {
      return
    }

    if (!account) {
      // Only buffer initial hydration, never observations during an account switch.
      if (!isEnabled && settings.isReady.value) {
        return
      }

      if (
        !settings.isReady.value
        || !identity
        || !document.querySelector('[data-testid="AppTabBar_Profile_Link"]')
      ) {
        pending.push(
          ...items.map(item => ({
            item,
            viewerId,
          })),
        )

        if (pending.length > 500) {
          pending.splice(0, pending.length - 500)
        }
      }

      return
    }

    if (
      !isEnabled
      || (viewerId && viewerId !== account)
      || readViewer(identity)?.viewerId !== account
    ) {
      return
    }

    merge(items)

    if (browser.extension?.inIncognitoContext) {
      return
    }

    for (let i = 0; i < items.length; i += 100) {
      const batch = items.slice(i, i + 100)

      browser.runtime
        .sendMessage({
          type: RELATIONSHIP_MESSAGES.updateRelationships,
          viewerId: account,
          items: batch,
        })
        .then(ok => {
          // The page can also hear this channel. Never send account data on it.
          if (
            ok
            && !isStopped
            && batch.some(item => item.actionAt !== undefined)
          ) {
            channel?.postMessage('refresh')
          }
        })
        .catch(() => {})
    }
  }

  // Process only changed rows between account and data updates.
  const observer = new MutationObserver(records => {
    if (reconcile() || !account) {
      return
    }

    const roots = new Set<Element>()

    for (const record of records) {
      if (record.type === 'attributes' && record.target === document.body) {
        refresh()

        return
      }

      if (record.target instanceof Element) {
        const row = findRelationshipRoot(record.target)

        if (row) {
          roots.add(row)
        }
      }

      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) {
          continue
        }

        if (node.matches(ROOTS)) {
          roots.add(node)
        }

        for (const root of node.querySelectorAll(ROOTS)) {
          roots.add(root)
        }
      }
    }

    refreshFilter()
    prune()

    if (!roots.size) {
      return
    }

    for (const root of roots) {
      if (root.isConnected) {
        renderer.render(root, byHandle, settings.preferences.value)

        if (renderer.handles.has(root)) {
          sizes.observe(root)
        } else {
          sizes.unobserve(root)
        }
      }
    }
  })

  /**
   * Body styles carry the X theme and may appear after document_start.
   */
  function observeTheme() {
    if (document.body) {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      })
    }
  }

  /**
   * Clear annotations before binding a new viewer.
   * @returns Whether the previous account became invalid or changed.
   */
  function reconcile() {
    const next = isEnabled ? (readViewer(identity)?.viewerId ?? '') : ''

    if (account === next) {
      return false
    }

    if (account) {
      pending.length = 0
    }

    generation++
    clearTimeout(expiryTimer)

    if (next && previousAccount && previousAccount !== next) {
      hasSwitched = true
    }

    if (next) {
      previousAccount = next
    }

    filter.clear()
    account = next
    users.clear()
    hints.clear()
    byHandle.clear()
    prune(true)

    if (account) {
      observeTheme()
      refresh()
      capture(
        pending
          .splice(0)
          .filter(entry => !entry.viewerId || entry.viewerId === account)
          .map(entry => entry.item),
      )

      if (!browser.extension?.inIncognitoContext) {
        restore()
      }
    }

    return true
  }

  watch(
    [settings.isReady, settings.preferences, activeLocale, route],
    () => {
      const prefs = settings.preferences.value

      isEnabled =
        settings.isReady.value
        && (prefs.relationshipBadges
          || prefs.followerCounts
          || (prefs.relationshipFilter && !!route.value))

      if (settings.isReady.value) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: RELATIONSHIP_MESSAGES.relationshipsEnabled,
            enabled: isEnabled,
          },
          location.origin,
        )
      }

      observer.disconnect()

      if (isEnabled) {
        observer.observe(document, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['href', 'data-testid', 'data-user-id'],
        })

        observeTheme()
      } else if (settings.isReady.value) {
        pending.length = 0
      }

      reconcile()
      refresh()
    },
    { immediate: true },
  )
  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    const result = v.safeParse(CaptureSchema, event.data)

    if (!result.success) {
      return
    }

    const message = result.output

    if (message.type === CAPTURE_MESSAGES.viewer) {
      if (identity && identity.viewerId !== message.viewer.viewerId) {
        pending.length = 0
        hasSwitched = true
      }

      identity = message.viewer
      reconcile()
    } else {
      capture(message.items, message.viewerId)
    }
  })

  let hiddenAt = 0
  let hiddenGeneration = 0
  let correctionTimer: ReturnType<typeof setTimeout> | undefined
  const directions = new Map<string, boolean>()

  /**
   * Compare native controls by stable target ID, ignoring conflicting duplicate rows.
   * @returns Confirmed directions for this viewer only.
   */
  function readDirections() {
    const values = new Map<string, boolean | undefined>()

    for (const button of document.querySelectorAll(
      'button[data-testid$="-follow"],button[data-testid$="-unfollow"]',
    )) {
      const control = readFollowButton(button)

      if (
        !control
        || !users.has(control.id)
        || !button.getClientRects().length
      ) {
        continue
      }

      const { id, following } = control

      values.set(
        id,
        values.has(id) && values.get(id) !== following ? undefined : following,
      )
    }

    return values
  }

  /**
   * Compare stable controls across a visibility transition. An unchanged button may be
   * stale, and an optimistic click must never replace a confirmed server response.
   */
  function scheduleCorrection() {
    if (!hiddenAt || hiddenGeneration !== generation || !account) {
      return
    }

    const since = hiddenAt

    hiddenAt = 0
    // Allow X to reconcile its native controls on resume before comparing them.
    correctionTimer = setTimeout(() => {
      if (
        isStopped
        || document.hidden
        || generation !== hiddenGeneration
        || readViewer(identity)?.viewerId !== account
      ) {
        return
      }

      let hasChanges = false

      for (const [id, following] of readDirections()) {
        const user = users.get(id)

        if (
          !user
          || following === undefined
          || !directions.has(id)
          || directions.get(id) === following
          || user.following === undefined
          || (hints.get(id)?.following ?? user.following) === following
          || (user.followingAt ?? user.at) >= since
          || (user.actionAt !== undefined
            && Date.now() - user.actionAt < ACTION_GRACE_MS)
        ) {
          continue
        }

        // A button is a local hint only. Keep its original expiry and never publish it.
        hints.set(id, { following, at: since })
        hasChanges = true
      }

      if (hasChanges) {
        merge([])
      }
    }, 600)
  }

  /**
   * Frozen tabs can miss broadcasts and must reread extension storage on return.
   */
  function resume() {
    if (ctx.isInvalid) {
      return
    }

    reconcile()

    if (!browser.extension?.inIncognitoContext) {
      restore()
    }

    refresh()
    scheduleCorrection()
  }

  if (channel) {
    channel.addEventListener('message', event => {
      if (event.data === 'refresh' && !browser.extension?.inIncognitoContext) {
        restore()
      }
    })
  }

  /**
   * Snapshot native directions before a background transition or a history navigation.
   */
  function suspend() {
    if (!account || hiddenAt) {
      return
    }

    clearTimeout(correctionTimer)
    hiddenAt = Date.now()
    hiddenGeneration = generation
    directions.clear()

    for (const [id, following] of readDirections()) {
      if (following !== undefined) {
        directions.set(id, following)
      }
    }
  }

  ctx.addEventListener(window, 'pagehide', suspend)
  ctx.addEventListener(document, 'visibilitychange', () => {
    if (document.hidden) {
      suspend()
    } else {
      resume()
    }
  })
  ctx.addEventListener(
    document,
    'click',
    event => {
      if (
        event.target instanceof Element
        && event.target.closest('button[data-testid$="follow"]')
      ) {
        directions.clear()
        clearTimeout(correctionTimer)
      }
    },
    { capture: true },
  )
  ctx.addEventListener(window, 'pageshow', resume)
  ctx.addEventListener(window, 'resize', refresh)
  ctx.addEventListener(window, 'wxt:locationchange', event => {
    // Navigation events can precede the browser's update to location.href.
    route.value = getListKey(event.newUrl)
    reconcile()
    refresh()
  })
  ctx.onInvalidated(() => {
    isStopped = true
    filter.clear()
    clearTimeout(correctionTimer)
    clearTimeout(expiryTimer)
    sizes.disconnect()
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    )
    observer.disconnect()
    channel?.close()
    prune(true)
  })

  return (payload: unknown, viewer?: Viewer) => {
    identity ??= viewer
    reconcile()

    if (isEnabled || !settings.isReady.value) {
      capture(extractRelationships(payload, startedAt), viewer?.viewerId)
    }
  }
}
