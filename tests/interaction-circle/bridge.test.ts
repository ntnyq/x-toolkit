import { expect, test, vi } from 'vitest'
import { observeCircle } from '~/features/interaction-circle/utils/pageBridge'
import { enableBackgroundFrames } from '~/features/visibility/utils/frames'
import type { ContentScriptContext } from '#imports'

const onMessage = vi.hoisted(() => ({
  addListener: vi.fn(),
  removeListener: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { runtime: { id: 'xtk', onMessage } },
}))

test.each(['activation', 'release', 'activation after release'])(
  'stops pulsing and scrolling on %s',
  phase => {
    const marker = `#xtk-circle-replies/${crypto.randomUUID()}`
    const location = new URL(`https://x.com/owner/with_replies${marker}`)
    const document = Object.assign(new EventTarget(), {
      hidden: true,
      documentElement: { scrollHeight: 5000 },
    })
    const native = vi.fn((_callback: FrameRequestCallback) => 1)
    const window = Object.assign(new EventTarget(), {
      requestAnimationFrame: native,
      cancelAnimationFrame: vi.fn(),
      scrollTo: vi.fn(),
      setTimeout: () => 1,
      clearTimeout: vi.fn(),
      postMessage(data: unknown) {
        window.dispatchEvent(
          Object.assign(new Event('message'), {
            data,
            origin: location.origin,
            source: window,
          }),
        )
      },
    })
    const scroll = vi.fn()

    document.addEventListener('scroll', scroll)

    for (const [key, value] of Object.entries({
      location,
      document,
      window,
      innerHeight: 800,
      scrollY: 4200,
    })) {
      vi.stubGlobal(key, value)
    }

    const ctx = {
      addEventListener(target: EventTarget, type: string, fn: EventListener) {
        return target.addEventListener(type, fn)
      },
      onInvalidated: vi.fn(),
    }

    enableBackgroundFrames(marker)
    observeCircle(ctx as unknown as ContentScriptContext)
    const draw = vi.fn()

    window.requestAnimationFrame(draw)
    const poll = onMessage.addListener.mock.calls.at(-1)![0]
    const reply = vi.fn()
    const message = {
      type: 'circle-poll',
      url: location.href,
      marker,
      scroll: true,
      retry: true,
      ownerId: '1',
      workerId: crypto.randomUUID(),
      claim: true,
    }

    poll(message, { id: 'foreign' }, reply)
    poll(
      { ...message, verify: true, url: 'https://x.com/home' },
      { id: 'xtk' },
      reply,
    )
    expect(reply).toHaveBeenLastCalledWith({ marker, error: 'detached' })
    poll({ ...message, verify: true }, { id: 'xtk' }, reply)
    expect(reply).toHaveBeenLastCalledWith({ marker, error: 'detached' })
    expect(draw).not.toHaveBeenCalled()
    poll({ ...message, identify: true }, { id: 'xtk' }, reply)
    const documentId = reply.mock.calls.at(-1)![0]

    Object.assign(message, { documentId })
    window.postMessage({ marker, page: { posts: [] } })
    poll(message, { id: 'xtk' }, reply)
    expect(reply).toHaveBeenCalledWith({ marker, error: 'invalid' })
    expect(window.scrollTo).toHaveBeenCalledWith(0, 1200)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(draw).toHaveBeenCalledTimes(1)
    poll({ ...message, verify: true }, { id: 'xtk' }, reply)
    expect(reply).toHaveBeenLastCalledWith(documentId)
    poll(
      { ...message, workerId: crypto.randomUUID(), verify: true },
      { id: 'xtk' },
      reply,
    )
    expect(reply).toHaveBeenLastCalledWith({ marker, error: 'detached' })
    poll(
      { ...message, claim: false, verify: true, confirm: true },
      { id: 'xtk' },
      reply,
    )
    expect(reply).toHaveBeenLastCalledWith({
      documentId,
      workerId: message.workerId,
    })
    const release = { ...message, type: 'circle-release', documentId }

    for (const invalid of [
      { workerId: crypto.randomUUID() },
      { documentId: crypto.randomUUID() },
      { documentId: undefined },
    ]) {
      poll({ ...release, ...invalid }, { id: 'xtk' }, reply)
      expect(reply).toHaveBeenLastCalledWith({ marker, error: 'detached' })
      expect(window.requestAnimationFrame).not.toBe(native)
    }

    if (phase === 'activation') {
      document.hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
    } else {
      poll(release, { id: 'xtk' }, reply)
    }

    expect(window.requestAnimationFrame).toBe(native)
    document.hidden = true
    poll(message, { id: 'xtk' }, reply)
    expect(reply).toHaveBeenLastCalledWith({ marker, error: 'detached' })
    expect(scroll).toHaveBeenCalledTimes(1)

    const replace = vi.fn()

    Object.assign(location, { replace })
    const navigate = {
      ...release,
      type: 'circle-navigate',
      nextUrl: `https://x.com/notifications/mentions${marker.replace('replies', 'mentions')}`,
    }

    if (phase === 'activation after release') {
      document.hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      document.hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    }

    for (const invalid of [
      { workerId: crypto.randomUUID() },
      { documentId: crypto.randomUUID() },
      { nextUrl: navigate.nextUrl.replace('x.com', 'example.org') },
      {
        nextUrl: navigate.nextUrl.replace(marker.split('/')[1]!, () =>
          crypto.randomUUID(),
        ),
      },
      { nextUrl: location.href },
    ]) {
      poll({ ...navigate, ...invalid }, { id: 'xtk' }, reply)
    }

    expect(replace).not.toHaveBeenCalled()
    poll(navigate, { id: 'xtk' }, reply)
    poll(navigate, { id: 'xtk' }, reply)

    expect(replace.mock.calls).toEqual(
      phase === 'release' ? [[navigate.nextUrl]] : [],
    )
  },
)
