import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import {
  canRecord,
  canTrackReading,
} from '~/entrypoints/content/browsingHistory'
import {
  observeDuplicates,
  readCandidate,
} from '~/entrypoints/content/duplicates'
import {
  DUPLICATE_WINDOWS,
  READING_DISPLAYS,
} from '~/features/browsing/constants'
import {
  matchDuplicate,
  readTimelineIdentity,
} from '~/features/browsing/utils/duplicates'
import {
  compareDuplicates,
  expireDuplicates,
} from '~/features/browsing/utils/duplicateStore'
import { ReadingSchema } from '~/features/browsing/utils/model'
import { createContentScriptContext } from '../helpers/contentScript'
import 'fake-indexeddb/auto'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'
import type {
  Fingerprint,
  TimelineIdentity,
} from '~/features/browsing/utils/duplicates'

const session = vi.hoisted(() => ({}))

vi.mock('#imports', () => ({
  browser: {
    storage: {
      session: {
        get: async () => session,
        set: async (values: unknown) => Object.assign(session, values),
      },
    },
  },
}))
vi.mock('#i18n', () => ({
  i18n: { t: (key: string) => key },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function article(id: string, text = '', extra = '') {
  return `<article><div><a href="https://x.com/user/status/${id}"><time></time></a><div data-testid="tweetText">${text}</div>${extra}</div></article>`
}

test('matches full media sets and normalized long text while retaining quotes, partial matches and short text', () => {
  const prefs = v.parse(ReadingSchema, {
    post: false,
    repost: false,
    video: true,
    photo: true,
    text: true,
  })
  const identities = new Map<string, TimelineIdentity>()
  const seen = new Map()
  const check = (id: string, ids: string[], text = '', quote = false) => {
    const { document } = parseHTML(article(id, text))

    identities.set(id, {
      id,
      quote,
      media: ids.map(media => ({
        id: media,
        type: 'photo',
      })),
    })
    const row = readCandidate(
      document.querySelector('article')!,
      identities,
      prefs,
    )

    return row ? matchDuplicate(seen, row) : null
  }

  expect(check('1', ['100', '101'])).toBeNull()
  expect(check('2', ['101', '100'])).toBe('photo')
  expect(check('3', ['100', '101', '102'])).toBeNull()
  expect(check('4', ['100', '101'], '', true)).toBeNull()
  expect(check('5', [], 'a'.repeat(30))).toBeNull()
  expect(check('6', [], 'a'.repeat(30))).toBeNull()
  expect(check('7', [], `é   ${'a'.repeat(30)}`)).toBeNull()
  expect(check('8', [], `e\u{301}\n${'a'.repeat(30)}`)).toBe('text')
  expect(
    readTimelineIdentity({
      rest_id: '3',
      legacy: {
        extended_entities: { media: [{ type: 'video', id_str: '400' }] },
      },
    })?.media,
  ).toEqual([{ type: 'video', id: '400' }])
})

test('associates repost entry IDs with original permalinks and preserves different commentary', () => {
  const { document } = parseHTML(
    `<div data-entry-id="tweet-202">${article(
      '101',
      'A very long commentary that differs from the original',
    )}</div>`,
  )
  const prefs = v.parse(ReadingSchema, { text: true })
  const node = document.querySelector('article')!
  const identities = new Map<string, TimelineIdentity>([
    ['202', { id: '202', original: '101', author: 'bob', quote: false }],
    ['101', { id: '101', quote: true }],
  ])

  expect(readCandidate(node, identities, prefs)).toMatchObject({
    author: 'bob',
    repost: true,
    keys: [
      { rule: 'post', key: 'post:202' },
      { rule: 'repost', key: 'repost:101' },
    ],
  })
})

test('keeps remounts, collapses reposts once, excludes exposure until expansion and resets on navigation', async () => {
  const { document } = parseHTML(
    `<html><head></head><body><div data-testid="primaryColumn"><nav role="tablist"><a role="tab" aria-selected="true"></a><a role="tab"></a></nav>${article('101')}${article('102')}${article('101')}</div></body></html>`,
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('location', new URL('https://x.com/home'))
  vi.stubGlobal('getComputedStyle', () => ({
    visibility: 'visible',
  }))
  const { ctx, invalidate } = createContentScriptContext()
  const scope = effectScope()
  const preferences = shallowRef(v.parse(ReadingSchema, { duplicates: true }))
  const identity = readTimelineIdentity({
    rest_id: '102',
    legacy: {
      retweeted_status_result: { result: { tweet: { rest_id: '101' } } },
    },
  })!

  expect(identity.original).toBe('101')
  let scan = () => {}
  const page = {
    scan: () => scan(),
    observe(callback: (nodes: Element[]) => void) {
      scan = () => callback([...document.querySelectorAll('article')])
      scan()

      return () => {
        scan = () => {}
      }
    },
  } as unknown as ReturnType<typeof createPageMedia>

  scope.run(() =>
    observeDuplicates(
      ctx,
      page,
      () => '12',
      new Map([['102', identity]]),
      preferences,
    ),
  )
  const [first, second, third] = [...document.querySelectorAll('article')] as [
    HTMLElement,
    HTMLElement,
    HTMLElement,
  ]

  await vi.waitFor(() =>
    expect(second.querySelector('button')?.textContent).toContain(
      'duplicates.repost',
    ),
  )
  expect(first.querySelector('button')).toBeNull()
  expect(third.querySelector('button')?.textContent).toContain(
    'duplicates.post',
  )
  first.dataset['xtkRead'] = READING_DISPLAYS.collapse
  expect(canTrackReading(first)).toBe(true)
  expect(canRecord(first)).toBe(false)
  delete first.dataset['xtkRead']
  expect(canRecord(second)).toBe(false)
  scan()
  expect(second.querySelectorAll('button')).toHaveLength(1)
  second.querySelector('button')!.click()
  expect(canRecord(second)).toBe(true)
  first.remove()
  scan()
  await vi.waitFor(() => expect(canRecord(third)).toBe(true))
  third.remove()
  second.outerHTML = article('101')
  scan()
  await vi.waitFor(() =>
    expect(document.querySelector('[data-xtk-duplicate]')).toBeNull(),
  )
  const node = document.querySelector('article')!

  node.outerHTML = article('102')
  scan()
  await vi.waitFor(() => expect(document.querySelector('button')).toBeTruthy())
  document.querySelector('[aria-selected]')!.removeAttribute('aria-selected')
  document
    .querySelectorAll('[role="tab"]')[1]!
    .setAttribute('aria-selected', 'true')
  scan()
  await vi.waitFor(() =>
    expect(document.querySelector('[data-xtk-duplicate]')).toBeNull(),
  )
  location.pathname = '/search'
  scan()
  expect(document.querySelector('button')).toBeNull()
  preferences.value = { ...preferences.value, duplicates: false }
  await nextTick()
  expect(document.querySelector('style')).toBeNull()
  scope.stop()
  invalidate()
})

test('serializes first occurrences by account, keeps session separate and expires timed digests', async () => {
  const row = (owner: string): Fingerprint => ({
    owner,
    repost: false,
    keys: [{ rule: 'video', key: 'video:42' }],
  })

  expect(
    await Promise.all(
      ['a', 'b'].map(id =>
        compareDuplicates('1', DUPLICATE_WINDOWS.session, [row(id)]),
      ),
    ),
  ).toEqual([[null], ['video']])
  expect(
    await compareDuplicates('2', DUPLICATE_WINDOWS.session, [row('b')]),
  ).toEqual([null])
  vi.useFakeTimers({ toFake: ['Date'] })
  expect(
    await compareDuplicates('1', DUPLICATE_WINDOWS.day, [row('a'), row('b')]),
  ).toEqual([null, 'video'])
  expect(
    await compareDuplicates('1', DUPLICATE_WINDOWS.day, [row('a')]),
  ).toEqual([null])
  expect(
    await compareDuplicates('2', DUPLICATE_WINDOWS.day, [row('b')]),
  ).toEqual([null])
  vi.setSystemTime(Date.now() + 86400000)
  await expireDuplicates()
  expect(
    await compareDuplicates('1', DUPLICATE_WINDOWS.day, [row('b')]),
  ).toEqual([null])
})

test('recognizes redesigned More buttons and ignores embedded menus', async () => {
  const { findMenuArticle } = await import('~/entrypoints/content/articleMedia')
  const trigger =
    '<button data-slot="xds-menu-trigger"><svg><use href="#icon-more-dots-hor"/></svg></button>'
  const { document } = parseHTML(
    `<article>${trigger}<div data-testid="quoteTweet">${trigger}</div></article>`,
  )
  const [outer, quote] = document.querySelectorAll('svg')

  expect(findMenuArticle(outer!)).toBe(document.querySelector('article'))
  expect(findMenuArticle(quote!)).toBeNull()
})

test('uses only complete outer text in redesigned timelines', () => {
  const text = 'This is long enough to identify a repeated post.'
  const { document } = parseHTML(
    `<article><a href="https://x.com/user/status/123"><time></time></a>
    <div dir="auto" lang="en"><span id="_r_2e_-text">${text}</span> <button lang="en">Show more</button></div></article>`,
  )
  const node = document.querySelector('article')!
  const prefs = v.parse(ReadingSchema, {
    post: false,
    repost: false,
    text: true,
  })

  expect(readCandidate(node, new Map(), prefs)).toBeUndefined()
  node.querySelector('button')!.remove()
  expect(readCandidate(node, new Map(), prefs)?.keys).toEqual([
    { rule: 'text', key: `text:${text}` },
  ])
})

test('dismisses the expanded X menu through its own trigger', async () => {
  const { closePostMenu } = await import('~/entrypoints/content/articleMedia')
  const { document } = parseHTML(
    '<article><button id="more" data-slot="xds-menu-trigger" aria-expanded="true"><svg><use href="#icon-more-dots-hor"/></svg></button></article><div role="menu" aria-labelledby="more"><button id="read"></button></div>',
  )

  vi.stubGlobal('document', document)
  const close = vi.fn()

  document.querySelector('#more')!.addEventListener('click', close)
  closePostMenu(document.querySelector<HTMLElement>('#read')!)
  expect(close).toHaveBeenCalledOnce()
})
