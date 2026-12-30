import * as v from 'valibot'
import { watch } from 'vue'
import { i18n } from '#i18n'
import { MEDIA_KINDS } from '~/constants/media'
import { MAX_CACHED_POSTS, MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { requestHistory } from '~/features/browsing-history/utils/client'
import { DUPLICATE_RULES, TIMELINE_SCOPE } from '~/features/browsing/constants'
import {
  matchDuplicate,
  TimelineIdentitySchema,
} from '~/features/browsing/utils/duplicates'
import { getReadingSource } from '~/features/browsing/utils/model'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { sha256Hex } from '~/utils/sha256Hex'
import {
  findPostBody,
  isPostTruncated,
  resolveArticlePostId,
} from './articleMedia'
import { isTimelineArticle } from './browsingHistory'
import type { ContentScriptContext } from '#imports'
import type {
  Fingerprint,
  ReadingSchema,
  TimelineIdentity,
} from '~/features/browsing'
import type { ReadingPreferences } from '~/features/preferences'
import type { createPageMedia } from './pageMedia'

/**
 * Check the bridge separately from the downloadable media channel.
 */
const captureSchema = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal(CAPTURE_MESSAGES.timelineIdentities),
  items: v.pipe(v.array(TimelineIdentitySchema), v.maxLength(100)),
})

/**
 * Keep public metadata from responses arriving before the UI mounts.
 * @param ctx - Lifetime of the isolated script.
 * @param refresh - Schedule a shared scan after late metadata arrives.
 * @returns Bounded lookup by post ID.
 */
export function observeTimelineIdentities(
  ctx: ContentScriptContext,
  refresh: () => void,
) {
  const identities = new Map<string, TimelineIdentity>()

  function add(items: TimelineIdentity[]) {
    for (const item of items) {
      // Home responses omit reply details needed when navigating back to a thread.
      const existing = identities.get(item.id)

      identities.delete(item.id)
      identities.set(
        item.id,
        existing?.parent && !item.parent ? { ...existing, ...item } : item,
      )

      if (identities.size > MAX_CACHED_POSTS * 4) {
        identities.delete(identities.keys().next().value!)
      }
    }

    refresh()
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent) => {
    if (
      event.source !== window
      || event.origin !== location.origin
      || event.data?.type !== CAPTURE_MESSAGES.timelineIdentities
    ) {
      return
    }

    const parsed = v.safeParse(captureSchema, event.data)

    if (!parsed.success) {
      return
    }

    add(parsed.output.items)
  })

  return {
    identities,
    add,
  }
}

/**
 * Preserve emoji rendered as images and explicit line breaks during comparison.
 * @param node - Outer post text or one of its descendants.
 * @returns Displayed text without injected controls.
 */
export function readBody(node: Node): string {
  if (node.nodeType === 3) {
    return node.textContent ?? ''
  }

  if (node.nodeName === 'IMG') {
    return (node as HTMLImageElement).alt
  }

  if (node.nodeName === 'BR') {
    return ' '
  }

  return [...node.childNodes].map(readBody).join('')
}

/**
 * Collect only the outer post's complete content. A repost permalink often
 * points directly to the original, so use its social context to identify it.
 * @param node - Eligible outer timeline article.
 * @param identities - Public metadata from Home and List responses.
 * @param prefs - Independent matching rules.
 * @returns Occurrence and ordered comparison keys when identity is reliable.
 */
export function readCandidate(
  node: Element,
  identities: Map<string, TimelineIdentity>,
  prefs: v.InferOutput<typeof ReadingSchema>,
) {
  const id = resolveArticlePostId(node)

  if (!id) {
    return
  }

  // Repost entry IDs can differ from the original permalink in the article.
  const entry = node.closest<HTMLElement>('[data-entry-id]')?.dataset['entryId']
  const entryId = /(?:^|-)tweet-(\d+)$/.exec(entry ?? '')?.[1]
  const wrapper = entryId && identities.get(entryId)
  const item = wrapper && wrapper.original === id ? wrapper : identities.get(id)
  const social = node.querySelector('[data-testid="socialContext"]')
  const link = social?.closest('a[href]') ?? social?.querySelector('a[href]')
  const handle = /^\/(\w{1,30})\/?$/.exec(link?.getAttribute('href') ?? '')?.[1]

  if (social && !handle && !item?.original) {
    return
  }

  const original = item?.original ?? id
  const repost = Boolean(item?.original || handle)
  const author = repost
    ? item?.original
      ? item.author
      : handle
    : (item?.author
      ?? node
        .querySelector('time')
        ?.closest('a')
        ?.getAttribute('href')
        ?.split('/')[1])

  const post =
    repost && !item?.original
      ? `${original}@${handle?.toLowerCase()}`
      : (item?.id ?? id)
  const keys: Fingerprint['keys'] = []

  if (prefs.post) {
    keys.push({ rule: 'post', key: `post:${post}` })
  }

  if (prefs.repost) {
    keys.push({ rule: 'repost', key: `repost:${original}` })
  }

  const source = identities.get(original)

  if (
    !source?.quote
    && !node.querySelector(
      '[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"],[role="link"] [data-testid="User-Name"]',
    )
  ) {
    const media = source?.media

    if (
      media?.length
      && media.every(m =>
        m.type === MEDIA_KINDS.photo ? prefs.photo : prefs.video,
      )
    ) {
      const rule = media.some(m => m.type !== MEDIA_KINDS.photo)
        ? 'video'
        : 'photo'

      keys.push({
        rule,
        key: `${rule}:${media
          .map(m => m.id)
          .sort()
          .join(',')}`,
      })
    }

    if (prefs.text && !isPostTruncated(node)) {
      const body = findPostBody(node)
      const text =
        body && readBody(body).normalize().replace(/\s+/gu, ' ').trim()

      // Count Unicode code points so short greetings with emoji stay visible.
      if (text && [...text].length > 30) {
        keys.push({ rule: 'text', key: `text:${text}` })
      }
    }
  }

  if (keys.length) {
    return {
      owner: `${post}:${entry ?? ''}`,
      repost,
      keys,
      author,
    }
  }
}

/**
 * A mounted occurrence keeps its manual expansion until recycled.
 */
interface Row {
  /**
   * Includes the timeline and all evidence used for comparison.
   */
  signature: string
  /**
   * One control even if several rules matched.
   */
  button?: HTMLButtonElement
}

/**
 * Observe Home and Lists independently from read marks.
 * @param ctx - Content script lifetime.
 * @param page - Shared scan subscription.
 * @param getViewer - Account verified against the current navigation.
 * @param identities - Recent public tweet metadata.
 * @param preferences - Shared live settings for observation and rule changes.
 */
export function observeDuplicates(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  getViewer: () => string | undefined,
  identities: Map<string, TimelineIdentity>,
  preferences: ReadingPreferences['preferences'],
) {
  const rows = new Map<HTMLElement, Row>()
  const timelines = new Map<
    string,
    Map<string, Pick<Fingerprint, 'owner' | 'repost'>>
  >()
  const instance = crypto.randomUUID()
  let queue = Promise.resolve()
  let account = ''

  function reset(node: HTMLElement) {
    rows.get(node)?.button?.remove()
    delete node.dataset['xtkDuplicate']
    rows.delete(node)
  }

  function clear() {
    for (const node of rows.keys()) {
      reset(node)
    }
  }

  function getTimeline() {
    const source = getReadingSource(location.href)

    if (source === 'lists') {
      return location.pathname
    }

    if (source !== 'home') {
      return
    }

    const tabs = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="primaryColumn"] [role="tablist"] [role="tab"]',
      ),
    ]

    const selected = tabs.find(
      tab => tab.getAttribute('aria-selected') === 'true',
    )

    if (selected) {
      const pinned = selected.getAttribute('href')

      if (pinned && /^\/i\/lists\/\d+$/.test(pinned)) {
        return pinned
      }

      const name = selected.dataset['testid']

      return `home:${
        name === 'ForYou' || name === 'Following'
          ? name
          : tabs.indexOf(selected)
      }`
    }

    return document.querySelector('main [id^="urt:home"]')?.id ?? 'home'
  }

  function scan(nodes: Element[]) {
    const timeline = getTimeline()
    const viewer = timeline && getViewer()

    if (!viewer || !timeline || account !== viewer) {
      clear()

      if (!viewer || !timeline) {
        return
      }

      timelines.clear()
      account = viewer
    }

    const prefs = preferences.value
    const seen =
      timelines.get(timeline)
      ?? new Map<string, Pick<Fingerprint, 'owner' | 'repost'>>()

    // Bound inactive lists and long-running infinite scroll independently.
    timelines.delete(timeline)
    timelines.set(timeline, seen)

    if (timelines.size > 12) {
      timelines.delete(timelines.keys().next().value!)
    }

    const pending: {
      node: HTMLElement
      row: Row
      candidate: Fingerprint
      author?: string
    }[] = []
    const occurrences = new Map<string, number>()

    const mounted = new Set(nodes)

    for (const node of rows.keys()) {
      if (!mounted.has(node)) {
        reset(node)
      }
    }

    for (const article of nodes) {
      const node = article as HTMLElement
      const candidate =
        !node.closest('[data-testid="sidebarColumn"],[role="dialog"]')
        && isTimelineArticle(node)
          ? readCandidate(node, identities, prefs)
          : undefined

      if (!candidate) {
        reset(node)
        continue
      }

      // Simultaneously mounted copies are distinct. With no stable entry ID,
      // a lone remount always gets the original owner's identity.
      const count = occurrences.get(candidate.owner) ?? 0

      occurrences.set(candidate.owner, count + 1)
      const old = rows.get(node)
      const signature = JSON.stringify([timeline, candidate, count])

      if (old?.signature === signature) {
        if (old.button && old.button.parentElement !== node) {
          node.prepend(old.button)
        }

        continue
      }

      reset(node)
      candidate.owner += `:${count}`
      const row = { signature }

      rows.set(node, row)
      node.dataset['xtkDuplicate'] = 'pending'
      pending.push({ node, row, candidate, author: candidate.author })
    }

    if (!pending.length) {
      return
    }

    const current = () =>
      account === viewer
      && getViewer() === viewer
      && timeline === getTimeline()
      && !ctx.isInvalid
      && pending.some(({ node, row }) => rows.get(node) === row)

    // Serialize scans to keep the earliest occurrence even when digest work
    // or background storage for a later batch completes faster.
    async function compare() {
      for (let i = 0; i < pending.length; i += 100) {
        const batch = pending
          .slice(i, i + 100)
          .filter(({ node, row }) => rows.get(node) === row)

        if (!batch.length || !current()) {
          continue
        }

        const fingerprints = await Promise.all(
          batch.map(async ({ candidate }) => ({
            owner: await sha256Hex(`${instance + timeline}:${candidate.owner}`),
            repost: candidate.repost,
            keys: await Promise.all(
              candidate.keys.map(async ({ rule, key }) => ({
                rule,
                key: await sha256Hex(key),
              })),
            ),
          })),
        )

        if (!current()) {
          return
        }

        const reasons =
          prefs.scope === TIMELINE_SCOPE
            ? fingerprints.map(fp => matchDuplicate(seen, fp))
            : await requestHistory(
                {
                  type: HISTORY_MESSAGES.duplicates,
                  viewerId: account,
                  scope: prefs.scope,
                  rows: fingerprints,
                },
                v.pipe(
                  v.array(v.nullable(v.picklist(DUPLICATE_RULES))),
                  v.length(batch.length),
                ),
              )

        if (!current()) {
          return
        }

        while (seen.size > 10000) {
          seen.delete(seen.keys().next().value!)
        }

        for (const [index, { node, row, author }] of batch.entries()) {
          if (rows.get(node) !== row) {
            continue
          }

          const reason = reasons[index]

          if (!reason) {
            delete node.dataset['xtkDuplicate']
            continue
          }

          const button = document.createElement('button')

          button.type = 'button'
          button.className = 'xtk-duplicate'
          button.textContent = [
            i18n.t(`duplicates.${reason}`),
            author ? `@${author}` : '',
            `${i18n.t('reading.expand')} ▾`,
          ]
            .filter(Boolean)
            .join(' · ')
          button.addEventListener('click', event => {
            event.preventDefault()
            event.stopPropagation()

            if (rows.get(node) !== row) {
              return
            }

            node.dataset['xtkDuplicate'] = 'expanded'
            button.remove()
            row.button = undefined
            page.scan()
          })
          row.button = button
          node.dataset['xtkDuplicate'] = 'collapsed'
          node.prepend(button)
        }
      }
    }

    queue = queue
      .then(compare)
      .catch(() => {})
      .finally(() => {
        // Fail open on storage errors and resume exposure checks for visible rows.
        for (const { node, row } of pending) {
          if (
            rows.get(node) === row
            && node.dataset['xtkDuplicate'] === 'pending'
          ) {
            delete node.dataset['xtkDuplicate']
          }
        }

        if (
          !ctx.isInvalid
          && pending.some(({ node, row }) => rows.get(node) === row)
        ) {
          page.scan()
        }
      })
  }

  const refresh = () => {
    if (preferences.value.duplicates) {
      page.scan()
    }
  }

  ctx.addEventListener(window, 'wxt:locationchange', refresh)
  ctx.addEventListener(window, 'focus', refresh)
  watch(
    () => {
      const prefs = preferences.value

      return prefs.duplicates
        ? [prefs.scope, ...DUPLICATE_RULES.map(rule => prefs[rule])].join(':')
        : ''
    },
    (rules, _, cleanup) => {
      if (!rules) {
        return
      }

      const style = document.createElement('style')

      style.textContent = `
      article[data-xtk-duplicate="collapsed"]>:not(.xtk-duplicate){display:none!important}
      article[data-xtk-duplicate="collapsed"]>.xtk-duplicate{display:block!important;color:inherit;background:none;border:0;cursor:pointer;font:500 13px system-ui;text-align:start;padding:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;width:100%;box-sizing:border-box}
      article>.xtk-duplicate:hover{background:rgba(128,128,128,.15)}`
      document.head.append(style)
      const stop = page.observe(scan)

      cleanup(() => {
        stop()
        clear()
        timelines.clear()
        style.remove()

        if (!ctx.isInvalid) {
          page.scan()
        }
      })
    },
    { immediate: true },
  )
}
