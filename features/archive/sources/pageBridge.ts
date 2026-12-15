import * as v from 'valibot'
import { browser } from '#imports'
import { MAX_CACHED_POSTS } from '~/constants/video'
import { Binding, CapturedProfile } from '~/schemas/archive/messages'
import { extractProfile, profileRoute } from './pageCapture'
import type { ContentScriptContext } from '#imports'
import type { ArchivePost, Profile } from '~/schemas/archive/model'

export function observeProfile(ctx: ContentScriptContext) {
  const cached = new Map<string, ArchivePost>()
  let profile: Profile | undefined
  let binding: v.InferOutput<typeof Binding> | undefined
  let pending = Promise.resolve()
  const current = () =>
    profile?.author.toLowerCase() === profileRoute(location.href)
      ? profile
      : undefined

  function send(posts: ArchivePost[]) {
    const owner = binding

    if (!owner || owner.profile.userId !== current()?.userId) {
      return
    }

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
          if (binding !== owner || !current() || ctx.isInvalid) {
            return
          }

          const response: unknown = await browser.runtime.sendMessage({
            type: 'archive-capture-posts',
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
        .sendMessage({ type: 'archive-detach', id, run })
        .catch(() => undefined)
    }

    cached.clear()
    profile = undefined
  }

  function accept(result: ReturnType<typeof extractProfile>) {
    if (
      !result
      || result.profile.author.toLowerCase() !== profileRoute(location.href)
    ) {
      return
    }

    if (profile && profile.userId !== result.profile.userId) {
      detach()
    }

    profile = result.profile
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
      || !profileRoute(location.href)
    ) {
      return
    }

    const parsed = v.safeParse(CapturedProfile, event.data)

    if (parsed.success && parsed.output.route === profileRoute(location.href)) {
      accept(parsed.output)
    }
  })
  ctx.addEventListener(window, 'wxt:locationchange', () => {
    if (!current()) {
      detach()
    }
  })

  return {
    embedded(payload: unknown) {
      const route = profileRoute(location.href)

      if (route) {
        accept(extractProfile(payload, route))
      }
    },
    current,
    bind(value: unknown) {
      const parsed = v.safeParse(Binding, value)

      if (
        !parsed.success
        || parsed.output.profile.userId !== current()?.userId
      ) {
        return false
      }

      binding = parsed.output
      send([...cached.values()])

      return true
    },
  }
}
