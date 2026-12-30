import * as v from 'valibot'
import { browser } from '#imports'
import { MAX_CACHED_POSTS } from '~/constants/video'
import {
  AUTO_FRAGMENT,
  MAX_RESULTS,
} from '~/features/visibility/constants/checks'
import { mergeSignals } from '~/features/visibility/utils/profile'
import { Binding, CapturedProfile } from '~/schemas/archive/messages'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import {
  extractProfileAndPosts,
  extractProfileHandleFromUrl,
} from './pageCapture'
import type { ContentScriptContext } from '#imports'
import type { Signals } from '~/features/visibility'
import type { ArchivePost, ArchiveProfile } from '~/schemas/archive/model'

/**
 * Tracks the current profile and forwards its captured posts in order to a bound run.
 *
 * @param ctx - Content script context that owns the page and navigation listeners.
 * @returns Handlers for embedded data, current profile lookup and scan binding.
 */
export function observeProfile(ctx: ContentScriptContext) {
  // Only the temporary automatic page needs to accumulate more than one hundred posts.
  const sampleLimit =
    globalThis.location?.hash === AUTO_FRAGMENT ? MAX_RESULTS : undefined
  const cached = new Map<string, ArchivePost>()
  let signals: Signals = { samples: [] }
  let profile: ArchiveProfile | undefined
  let binding: v.InferOutput<typeof Binding> | undefined
  let pending = Promise.resolve()
  const getCurrentProfile = () =>
    profile?.author.toLowerCase() === extractProfileHandleFromUrl(location.href)
      ? profile
      : undefined

  function send(posts: ArchivePost[]) {
    const owner = binding

    if (!owner || owner.profile.userId !== getCurrentProfile()?.userId) {
      return
    }

    // The capture message schema accepts at most 100 posts per batch.
    for (let i = 0; i < posts.length; i += 100) {
      const batch = posts
        .slice(i, i + 100)
        .map(post =>
          owner.text
            ? post
            : { ...post, text: undefined, completeness: 'none' },
        )

      pending = pending
        .then(async () => {
          if (binding !== owner || !getCurrentProfile() || ctx.isInvalid) {
            return
          }

          const response: unknown = await browser.runtime.sendMessage({
            type: ARCHIVE_MESSAGES.capturePosts,
            id: owner.id,
            run: owner.run,
            posts: batch,
          })

          if (
            !v.is(v.object({ ok: v.literal(true) }), response)
            && binding === owner
          ) {
            binding = undefined
          }
        })
        .catch(() => {
          if (binding === owner) {
            binding = undefined
          }
        })
    }
  }

  function detach() {
    if (binding) {
      const { id, run } = binding

      binding = undefined
      browser.runtime
        .sendMessage({ type: ARCHIVE_MESSAGES.detach, id, run })
        .catch(() => undefined)
    }

    cached.clear()
    signals = { samples: [] }
    profile = undefined
  }

  function accept(
    result:
      | ReturnType<typeof extractProfileAndPosts>
      | v.InferOutput<typeof CapturedProfile>,
  ) {
    if (
      !result
      || result.profile.author.toLowerCase()
        !== extractProfileHandleFromUrl(location.href)
    ) {
      return
    }

    if (profile && profile.userId !== result.profile.userId) {
      detach()
    }

    profile = result.profile

    if (result.signals) {
      signals = mergeSignals(signals, result.signals, sampleLimit)
    }

    const posts = result.posts.filter(
      post => post.userId === result.profile.userId,
    )

    send(posts)

    for (const post of posts) {
      cached.set(post.id, post)
      const first = cached.keys().next().value

      if (first && cached.size > MAX_CACHED_POSTS) {
        cached.delete(first)
      }
    }
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (
      event.source !== window
      || event.origin !== location.origin
      || !extractProfileHandleFromUrl(location.href)
    ) {
      return
    }

    const parsed = v.safeParse(CapturedProfile, event.data)

    if (
      parsed.success
      && parsed.output.route === extractProfileHandleFromUrl(location.href)
    ) {
      accept(parsed.output)
    }
  })
  ctx.addEventListener(window, 'wxt:locationchange', event => {
    // Drop the previous identity before a profile shortcut can reuse a stale ID.
    if (
      !profile
      || profile.author.toLowerCase()
        !== extractProfileHandleFromUrl(event.newUrl.href)
    ) {
      detach()
    }
  })

  return {
    handleEmbeddedProfile(payload: unknown) {
      const route = extractProfileHandleFromUrl(location.href)

      if (route) {
        accept(extractProfileAndPosts(payload, route))
      }
    },
    getCurrentProfile,
    /**
     * @returns Flags only while the captured identity matches the visible route.
     */
    getVisibility() {
      const current = getCurrentProfile()

      return current
        ? { author: current.author, userId: current.userId, signals }
        : null
    },
    bindProfileScan(value: unknown) {
      const parsed = v.safeParse(Binding, value)

      if (
        !parsed.success
        || parsed.output.profile.userId !== getCurrentProfile()?.userId
      ) {
        return false
      }

      binding = parsed.output
      send([...cached.values()])

      return true
    },
  }
}
