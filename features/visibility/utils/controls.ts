import * as v from 'valibot'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import {
  CHECK_ACTIONS,
  CHECK_REASONS,
  CHECK_WAITING,
  REPLY_SORT_ORDER,
  REPLY_SORTS,
} from '../constants/automatic'
import {
  MAX_RESULTS,
  SPAM_LABEL,
  VISIBILITY_MESSAGES,
} from '../constants/checks'
import type { Snapshot } from '../types'

/**
 * The report can only advance a known timeline or request an exact username.
 */
export const AdvanceSchema = v.strictObject({
  type: v.literal(VISIBILITY_MESSAGES.advance),
  author: AuthorSchema,
  parent: v.optional(PostIdSchema),
  action: v.picklist([...Object.values(CHECK_ACTIONS), ...REPLY_SORT_ORDER]),
})

/**
 * Match the two reply order controls separately from the popularity sort.
 */
const RELEVANT =
  /^(?:Relevant|Most relevant|相关性|最相关|相關性|最相關|関連性|関連性の高い順|관련성|관련성 높은 순)$/i
/**
 * Localized menu choices for chronological replies.
 */
const RECENT =
  /^(?:Recent|Latest|Most recent|最新|最近|新着|新しい順|최신|최신순)$/i

/**
 * @param selector - Selector limited to native X controls.
 * @param label - Exact accessible name in a supported language.
 * @param parent - Only allow article menus belonging to this focal post.
 * @returns Matching control outside posts or the focal sort menu.
 */
function findControl(selector: string, label: RegExp, parent?: string) {
  return [...document.querySelectorAll<HTMLElement>(selector)].find(
    node =>
      !node.closest('[aria-hidden="true"]')
      && (!node.closest('article')
        || (parent
          && node.matches('button[aria-haspopup="menu"]')
          && [
            ...(node
              .closest('article[data-testid="tweet"]')
              ?.querySelectorAll('a[href]') ?? []),
          ].some(link => {
            const path = link.getAttribute('href') ?? ''

            if (!/^\/\w+\/status\/\d+$/.test(path)) {
              return false
            }

            const href = new URL(path, location.href)

            return extractPostIdFromUrl(href.href) === parent
          })))
      && label.test(
        (node.getAttribute('aria-label') || node.textContent || '').trim(),
      ),
  )
}

/**
 * Limit suggestions to the search field controlled by X.
 */
const SEARCH_INPUT =
  'input[data-testid="SearchBox_Search_Input"],input[role="combobox"][enterkeyhint="search"]'

/**
 * @param author - Normalized handle typed into the current search box.
 * @returns Positive evidence from a real user option, excluding navigation shortcuts.
 */
export function hasAccountSuggestion(author: string) {
  const input = document.querySelector<HTMLInputElement>(SEARCH_INPUT)
  const listId =
    input?.getAttribute('aria-owns') ?? input?.getAttribute('aria-controls')
  const list =
    listId
    && [...document.querySelectorAll('[role="listbox"]')].find(
      node => node.id === listId,
    )

  if (
    input?.value.toLowerCase() !== author
    || input.getAttribute('aria-expanded') !== 'true'
    || !list
  ) {
    return false
  }

  return [
    ...list.querySelectorAll(
      '[role="option"] [data-testid="TypeaheadUser"] span',
    ),
  ].some(node => node.textContent?.trim().toLowerCase() === `@${author}`)
}

/**
 * Advance only an inactive, matching page. The caller verifies the original fragment and sender.
 * @param request - Validated command for the current sample.
 * @param loaded - Whether the requested sort has already returned data.
 * @returns Status for the report's bounded polling loop.
 */
export function advancePage(
  request: v.InferOutput<typeof AdvanceSchema>,
  loaded: boolean,
) {
  const { action, author, parent } = request
  const url = new URL(location.href)

  // Some inactive tabs remain visible. The report also verifies tabs.get().active before every command.
  if (
    (!document.hidden && document.hasFocus())
    || url.origin !== 'https://x.com'
  ) {
    return CHECK_REASONS.interrupted
  }

  if (/^\/(?:i\/flow\/login|login|account\/access)/.test(url.pathname)) {
    return CHECK_REASONS.login
  }

  if (action === CHECK_ACTIONS.profile || action === CHECK_ACTIONS.replies) {
    if (
      url.pathname.toLowerCase()
      !== `/${author}${action === CHECK_ACTIONS.replies ? '/with_replies' : ''}`
    ) {
      return CHECK_REASONS.interrupted
    }
  } else if (
    action === CHECK_ACTIONS.search
    || action === CHECK_ACTIONS.suggest
  ) {
    if (
      url.pathname !== '/search'
      || url.searchParams.get('q')?.toLowerCase() !== `from:${author}`
      || url.searchParams.get('f') !== 'live'
    ) {
      return CHECK_REASONS.interrupted
    }

    if (action === CHECK_ACTIONS.suggest) {
      const input = document.querySelector<HTMLInputElement>(SEARCH_INPUT)

      if (input && input.value !== author) {
        // Use the native setter so React receives the change without submitting a second search.
        input.focus({ preventScroll: true })

        // A hidden document can set activeElement without delivering React's focus event.
        if (document.hidden && input.getAttribute('aria-expanded') !== 'true') {
          input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        }

        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set?.call(input, author)
        input.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            data: author,
            inputType: 'insertText',
          }),
        )
      }

      return CHECK_WAITING
    }
  } else {
    if (!parent || extractPostIdFromUrl(location.href) !== parent) {
      return CHECK_REASONS.interrupted
    }

    const buttons = 'main button,main [role="button"]'
    const desired = action === REPLY_SORTS.recency ? RECENT : RELEVANT
    const other = findControl(
      buttons,
      action === REPLY_SORTS.recency ? RELEVANT : RECENT,
      parent,
    )

    if (!loaded) {
      const menu = findControl(
        '[role="menuitem"],[role="menuitemradio"]',
        desired,
      )

      if (menu) {
        menu.click()
      } else if (other && !document.querySelector('[role="menu"]')) {
        other.click()
      } else if (!other && !findControl(buttons, desired, parent)) {
        // A long virtualized thread can unmount its sorting menu at the bottom.
        window.scrollTo(0, 0)
      }

      return CHECK_WAITING
    }

    const spam = findControl(buttons, SPAM_LABEL)

    if (spam && !other) {
      spam.click()

      return CHECK_WAITING
    }
  }

  // Virtualized lists may ignore a jump to the bottom before mounting the next page.
  const bottom = Math.max(
    0,
    document.documentElement.scrollHeight - window.innerHeight,
  )
  const step = Math.max(window.innerHeight * 4, 2400)

  window.scrollTo(0, Math.min(bottom, window.scrollY + step))

  if (document.hidden) {
    document.dispatchEvent(new Event('scroll', { bubbles: true }))
  }

  return CHECK_WAITING
}

/**
 * Supplement response batches with timestamps rendered by the profile timeline.
 * @param snapshot - The captured account identity and its own timeline entries.
 * @returns A bounded copy that excludes quoted cards, reposts and other authors.
 */
export function includeRenderedPosts(snapshot: Snapshot) {
  const samples = new Map(
    snapshot.signals.samples.map(sample => [sample.id, sample]),
  )

  for (const article of document.querySelectorAll(
    'main article[data-testid="tweet"]',
  )) {
    if (samples.size >= MAX_RESULTS) {
      break
    }

    if (
      article.querySelector(
        '[data-testid="socialContext"],[data-testid="promotedIndicator"]',
      )
    ) {
      continue
    }

    const link = article
      .querySelector('[data-testid="User-Name"] a[href] time')
      ?.closest('a')
    const match = /^\/(\w+)\/status\/(\d{1,25})$/.exec(
      link?.getAttribute('href') ?? '',
    )

    if (
      match?.[1]?.toLowerCase() === snapshot.author.toLowerCase()
      && match[2]
      && !samples.has(match[2])
    ) {
      samples.set(match[2], { id: match[2] })
    }
  }

  return {
    ...snapshot,
    signals: { ...snapshot.signals, samples: [...samples.values()] },
  }
}
