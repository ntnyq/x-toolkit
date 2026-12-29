import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { BOOKMARK_FRAGMENT } from '~/features/bookmarks/constants'
import { observeBookmarks } from '~/features/bookmarks/utils/bridge'
import { isBookmarkPath } from '~/features/bookmarks/utils/routes'
import { PollSchema, ReplySchema } from '~/schemas/bookmarks/model'
import { createContentScriptContext } from '../helpers/contentScript'
import { stubGlobals } from '../helpers/globals'

vi.mock('#imports', () => ({
  browser: { extension: {} },
}))

const viewer = { viewerId: '123', handle: 'tester' }
const tab = '<a role="tab" aria-selected="true" href="/i/history"></a>'
const empty =
  '<div data-testid="emptyState"><span data-testid="empty_state_header_text"></span><span data-testid="empty_state_body_text"></span></div>'
const payload = {
  data: {
    bookmark_timeline_v2: {
      timeline: { instructions: [], responseObjects: {} },
    },
  },
}

afterEach(() => vi.unstubAllGlobals())

function setup(path = '/i/history') {
  const run = crypto.randomUUID()
  const location = new URL(`https://x.com${path}${BOOKMARK_FRAGMENT}${run}`)
  const { document } = parseHTML(
    '<html><body><main data-testid="primaryColumn"></main></body></html>',
  )
  const scrollBy = vi.fn()
  const window = { scrollBy }

  Object.assign(window, { top: window })
  const hasFocus = vi.fn(() => true)

  Object.assign(document, { hasFocus })
  stubGlobals({ location, document, window, innerHeight: 1000 })
  const ctx = createContentScriptContext()
  const bridge = observeBookmarks(ctx.ctx)!
  const column = document.querySelector('main')!
  const request = v.parse(PollSchema, {
    type: 'read-bookmarks',
    path,
    run,
    scroll: false,
  })
  const read = (scroll = false) =>
    v.parse(ReplySchema, bridge.read({ ...request, scroll }, viewer))
  const send = (page?: unknown, viewerId = viewer.viewerId) =>
    ctx.sendMessage({
      channel: MEDIA_CAPTURE_CHANNEL,
      type: 'bookmark-page',
      page,
      viewerId,
    })

  return {
    bridge,
    column,
    hasFocus,
    location,
    read,
    request,
    scrollBy,
    send,
  }
}

test('selects the native sidebar destination and excludes likes and folders from polling', () => {
  const { column, read, request } = setup('/home')

  for (const path of ['/i/history', '/i/bookmarks', '/i/bookmarks/all']) {
    column.innerHTML = `<header><nav><a href="${path}"></a></nav></header>`
    expect(read().path).toBe(path)
    expect(isBookmarkPath(path)).toBe(true)
    expect(v.is(PollSchema, { ...request, path })).toBe(true)
  }

  for (const path of [
    '/i/history/likes',
    '/i/bookmarks/123',
    '/i/history?filter=all',
  ]) {
    expect(isBookmarkPath(path)).toBe(false)
    expect(v.is(PollSchema, { ...request, path })).toBe(false)
  }
})

test('requires both initial empty instructions and the selected, settled native empty state', () => {
  const { bridge, column, read, hasFocus, scrollBy } = setup()

  column.innerHTML = tab + empty
  expect(read().page).toBeUndefined()
  bridge.capture(payload)

  for (const html of [
    empty,
    tab,
    tab.replace('/i/history', '/i/history/likes') + empty,
    ...[
      '<article></article>',
      '<i role="progressbar"></i>',
      '<div role="alert"></div>',
      '<div aria-busy="true"></div>',
    ].map(i => tab + empty + i),
  ]) {
    column.innerHTML = html
    expect(read().page).toBeUndefined()
  }

  column.innerHTML = tab + empty
  hasFocus.mockReturnValueOnce(false)
  expect(read().page).toBeUndefined()
  expect(read(true).page).toBeUndefined()
  expect(read().page).toMatchObject({ end: true, posts: [] })
  expect(read().page).toBeUndefined()
  expect(scrollBy).not.toHaveBeenCalled()
})

test('waits for the selected tab before consuming buffered pages and scrolling', () => {
  const { column, read, send, scrollBy, hasFocus, location, bridge, request } =
    setup()
  const page = { posts: [], unavailable: [], end: false, skipped: 0, next: 'a' }

  send(page)
  expect(read().page).toBeUndefined()
  column.innerHTML = tab
  expect(read().page).toEqual(page)
  hasFocus.mockReturnValueOnce(false)
  read(true)
  expect(scrollBy).not.toHaveBeenCalled()
  read(true)
  expect(scrollBy).toHaveBeenCalledWith(0, 850)
  location.pathname = '/i/history/likes'
  expect(bridge.read(request, viewer)).toBeUndefined()
  expect(scrollBy).toHaveBeenCalledTimes(1)
})

test('verification while paused does not consume a page or scroll', () => {
  const { bridge, request, column, send, scrollBy, read } = setup()
  const page = { posts: [], unavailable: [], end: true, skipped: 0 }

  column.innerHTML = tab
  send(page)
  const poll = v.parse(PollSchema, {
    ...request,
    type: 'verify-bookmarks',
    scroll: true,
  })
  const verified = bridge.read(poll, viewer)

  expect(verified).toMatchObject({ viewer, visible: true, failed: false })
  expect(verified).not.toHaveProperty('page', page)
  expect(read().page).toEqual(page)
  bridge.read(poll, viewer)
  expect(scrollBy).not.toHaveBeenCalled()
})

test('preserves failures even on an empty list and rejects evidence for another viewer', () => {
  for (const failure of ['error', 'viewer']) {
    const { column, send, read } = setup()

    column.innerHTML = tab + empty

    if (failure === 'error') {
      send()
    } else {
      send({ posts: [], unavailable: [], end: true, skipped: 0 }, '456')
    }

    expect(read()).toMatchObject({ failed: true, page: undefined })
  }
})
