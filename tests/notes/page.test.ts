import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { createNoteDialog } from '~/entrypoints/content/noteDialog'
import { createPageNotes } from '~/entrypoints/content/notes'
import {
  PostAuthorsSchema,
  readPostAuthor,
} from '~/features/notes/utils/authors'
import { NoteFrameRequestSchema } from '~/features/notes/utils/frame'
import { createContentScriptContext } from '../helpers/contentScript'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'

vi.mock('#imports', () => ({
  browser: {
    runtime: { getURL: (path: string) => `chrome-extension://test${path}` },
  },
}))
vi.mock('~/entrypoints/content/usePageTheme', () => ({
  usePageTheme() {
    return {
      value: 'dark',
    }
  },
}))
vi.mock('vue', async importOriginal => ({
  ...(await importOriginal<typeof import('vue')>()),
  render: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const owner = { handle: 'viewer', viewerId: '12' }
const profile = { author: 'Alice', userId: '345' }
const post = { ...profile, postId: '123' }
const capture = {
  channel: MEDIA_CAPTURE_CHANNEL,
  type: 'post-authors',
  items: [post],
}

function setup(html: string) {
  const { window } = parseHTML(`<html><body>${html}</body></html>`)

  vi.stubGlobal('window', window)
  vi.stubGlobal('HTMLElement', window.HTMLElement)
  vi.stubGlobal('document', window.document)
  vi.stubGlobal('location', new URL('https://x.com/Alice'))
  vi.stubGlobal('getComputedStyle', () => ({
    flexDirection: 'row',
  }))
  const scope = createContentScriptContext()
  const viewer = vi.fn<() => typeof owner | undefined>(() => owner)
  const notes = createPageNotes(scope.ctx, viewer, () => profile)
  let scan!: (articles: Element[]) => void
  const refresh = () => scan([...document.querySelectorAll('article')])

  notes.mount({
    observe(callback: typeof scan) {
      scan = callback
    },
    scheduleScan: refresh,
  } as ReturnType<typeof createPageMedia>)

  return {
    ...scope,
    viewer,
    notes,
    refresh,
  }
}

test('passes only numeric public identities from text posts through bounded batches', () => {
  const tweet = {
    rest_id: '123',
    legacy: { full_text: 'not included', user_id_str: '345' },
    core: { user_results: { result: { legacy: { screen_name: 'Alice' } } } },
  }

  expect(readPostAuthor(tweet)).toEqual(post)
  expect(readPostAuthor({ ...tweet, rest_id: 'bad' })).toBeUndefined()
  expect(v.is(PostAuthorsSchema, capture)).toBe(true)
  expect(
    v.is(PostAuthorsSchema, {
      ...capture,
      items: [{ ...post, reason: 'private' }],
    }),
  ).toBe(false)
  expect(
    v.is(PostAuthorsSchema, {
      ...capture,
      items: Array.from({ length: 101 }, () => post),
    }),
  ).toBe(false)
})

test('updates one button per visible account and rejects conflicting identities, recycled rows and synthetic clicks', () => {
  const { refresh, viewer, invalidate, sendMessage } = setup(`
    <div data-testid="UserName"><span>@Alice</span></div>
    <article><div data-testid="User-Name"><a href="/Alice">Alice</a><a href="/Alice/status/123">now</a></div>
      <div data-testid="quoteTweet"><div data-testid="User-Name"><a href="/Alice">Alice</a></div></div></article>
    <div data-testid="UserHoverCard"><div data-testid="UserAvatar-Container-Alice"></div><button data-testid="345-follow"></button><a href="/Alice">@Alice</a></div>`)
  const count = () => document.querySelectorAll('[data-xtk-note]').length

  refresh()
  expect(count()).toBe(2)
  sendMessage(capture)
  refresh()
  expect(count()).toBe(3)
  expect(
    document.querySelector(
      'a [data-xtk-note], [data-testid=quoteTweet] [data-xtk-note]',
    ),
  ).toBeNull()
  const button = document.querySelector<HTMLButtonElement>('article button')!

  button.click()
  expect(document.body.children).toHaveLength(3)
  document.querySelector('article a')!.setAttribute('href', '/Bob')
  refresh()
  expect(button.isConnected).toBe(false)
  document.querySelector<HTMLButtonElement>(
    '[data-testid="345-follow"]',
  )!.dataset['testid'] = '456-follow'
  refresh()
  expect(count()).toBe(1)
  viewer.mockReturnValue(undefined)
  refresh()
  expect(count()).toBe(0)
  viewer.mockReturnValue(owner)
  refresh()
  expect(count()).toBe(1)
  invalidate()
  expect(count()).toBe(0)
})

test('keeps the note button beside the display name in a stacked post header', () => {
  const { refresh, invalidate, sendMessage } = setup(`
    <article><div data-testid="User-Name" style="flex-direction:column">
      <div id="name"><div style="flex-direction:column"><a href="/Alice">Alice</a></div></div>
      <div><a href="/Alice">@Alice</a></div>
    </div><a href="/Alice/status/123"><time>now</time></a></article>`)

  vi.stubGlobal('getComputedStyle', (node: HTMLElement) => ({
    flexDirection: node.style.flexDirection || 'row',
  }))
  sendMessage(capture)
  refresh()
  expect(document.querySelector('#name > [data-xtk-note]')).toBeTruthy()
  const header = document.querySelector<HTMLElement>(
    '[data-testid="User-Name"]',
  )!

  header.style.flexDirection = 'row'
  refresh()
  expect(header.querySelectorAll('[data-xtk-note]')).toHaveLength(1)
  expect(header.lastElementChild?.matches('[data-xtk-note]')).toBe(true)
  invalidate()
})

test('supports redesigned profile photos, author groups and portal cards with embedded data', () => {
  const { notes, refresh, invalidate } = setup(`
    <main><div><a href="/Alice/photo"><div class="x-avatar"></div></a></div></main>
    <article><div class="x-middot-group"><a href="/Alice/status/123">now</a></div></article>
    <div data-base-ui-portal><div data-base-ui-focusable data-side="top"><div><a href="/Alice"><div class="x-avatar"></div></a></div><span><a href="/Alice">@Alice</a></span></div></div>`)

  notes.captureTweet({
    rest_id: '123',
    core: {
      user_results: {
        result: { rest_id: '345', core: { screen_name: 'Alice' } },
      },
    },
  })
  refresh()
  expect(document.querySelectorAll('[data-xtk-note]')).toHaveLength(3)
  document.querySelector('main a')!.setAttribute('href', '/bob/photo')
  refresh()
  expect(document.querySelectorAll('[data-xtk-note]')).toHaveLength(2)
  invalidate()
})

test('requires a single-use extension frame token and releases the dialog on account changes', () => {
  const { viewer, invalidate } = setup('')
  const token = crypto.randomUUID()

  vi.spyOn(crypto, 'randomUUID').mockReturnValue(token)
  const dialog = createNoteDialog(viewer)
  const target = { ...profile, ...owner }
  const request = { type: 'claim-note-frame', token } as const

  vi.stubGlobal('HTMLElement', window.HTMLElement)
  const native = document.createElement('dialog')

  Object.assign(native, { close: vi.fn(), showModal: vi.fn() })
  const create = document.createElement.bind(document)

  vi.spyOn(document, 'createElement').mockImplementation(tag =>
    tag === 'dialog' ? native : create(tag),
  )
  expect(v.is(NoteFrameRequestSchema, { ...request, target })).toBe(false)
  dialog.open(target, 'dim')
  expect(dialog.handleFrame({ ...request, token: 'other' })).toBeNull()
  expect(dialog.handleFrame(request)).toEqual({ target, theme: 'dim' })
  expect(dialog.handleFrame(request)).toBeNull()
  viewer.mockReturnValue({ ...owner, viewerId: '99' })
  dialog.reconcile()
  expect(native.close).toHaveBeenCalledOnce()
  expect(document.body.children).toHaveLength(0)
  invalidate()
})
