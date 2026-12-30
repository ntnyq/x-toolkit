import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { canRecord } from '~/entrypoints/content/browsingHistory'
import { observeReplies } from '~/entrypoints/content/replies'
import {
  DEFAULT_KEYWORD_FILTER,
  KEYWORD_MODES,
} from '~/features/browsing/constants'
import { readTimelineIdentity } from '~/features/browsing/utils/duplicates'
import {
  createKeywordMatcher,
  KeywordFilterSchema,
} from '~/features/browsing/utils/keywords'
import { ReadingSchema } from '~/features/browsing/utils/model'
import { createContentScriptContext } from '../helpers/contentScript'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'
import type { TimelineIdentity } from '~/features/browsing/utils/duplicates'
import type { KeywordRule } from '~/features/browsing/utils/keywords'

vi.mock('#imports', () => ({
  browser: {},
}))
vi.mock('#i18n', () => ({
  i18n: { t: (key: string) => key },
}))
afterEach(() => vi.unstubAllGlobals())

const rule: KeywordRule = {
  keyword: 'free',
  mode: KEYWORD_MODES.contains,
  target: 'text',
  caseSensitive: false,
  enabled: true,
}

test('normalizes literal rules, preserves case and whitespace options and segments words', () => {
  const match = createKeywordMatcher({
    ...DEFAULT_KEYWORD_FILTER,
    rules: [
      { ...rule, mode: KEYWORD_MODES.word },
      {
        ...rule,
        keyword: '加入 群聊',
        target: 'name',
        mode: KEYWORD_MODES.exact,
      },
      { ...rule, keyword: 'Sales', target: 'bio', caseSensitive: true },
      { ...rule, enabled: false, target: 'handle' },
    ],
  })

  expect(match({ text: 'ＦＲ\u{200B}ee!' })).toMatchObject({
    mode: KEYWORD_MODES.word,
  })
  expect(
    match({ text: 'freedom', bio: 'sales', handle: 'free' }),
  ).toBeUndefined()
  const phrase = createKeywordMatcher({
    ...DEFAULT_KEYWORD_FILTER,
    rules: [{ ...rule, keyword: 'free trial', mode: KEYWORD_MODES.word }],
  })

  expect(phrase({ text: 'free trials' })).toBeUndefined()
  expect(phrase({ text: 'notfree trial, free  trial!' })?.keyword).toBe(
    'free trial',
  )
  expect(match({ name: '加入   群聊' })).toMatchObject({ target: 'name' })
  expect(match({ name: '请加入 群聊' })).toBeUndefined()
  expect(match({ bio: 'Salesperson' })).toMatchObject({ target: 'bio' })
  expect(
    createKeywordMatcher({
      ...DEFAULT_KEYWORD_FILTER,
      spaces: false,
      rules: [{ ...rule, keyword: 'a b' }],
    })({ text: 'a  b' }),
  ).toBeUndefined()

  for (const keyword of ['', '\u{200B}', 'a'.repeat(129)]) {
    expect(
      v.is(KeywordFilterSchema, {
        ...DEFAULT_KEYWORD_FILTER,
        rules: [{ ...rule, keyword }],
      }),
    ).toBe(false)
  }

  expect(
    v.is(KeywordFilterSchema, {
      ...DEFAULT_KEYWORD_FILTER,
      rules: Array.from({ length: 501 }, () => rule),
    }),
  ).toBe(false)
})
test('extracts public profile fields and parent only from detail results', () => {
  const tweet = {
    rest_id: '2',
    legacy: { in_reply_to_status_id_str: '1' },
    core: {
      user_results: {
        result: {
          core: { screen_name: 'bob', name: 'Bob' },
          legacy: { description: 'bio' },
        },
      },
    },
  }

  expect(readTimelineIdentity(tweet, true)).toMatchObject({
    parent: '1',
    author: 'bob',
    name: 'Bob',
    bio: 'bio',
  })
  expect(readTimelineIdentity(tweet)?.bio).toBeUndefined()
})
test('filters descendants only, protects exempt replies and resets expansion on account, route and settings changes', async () => {
  const authors = [
    'root',
    'other',
    'nested',
    'ROOT',
    'viewer',
    'allowed',
    'unknown',
    'quote',
  ]
  const identities = new Map<string, TimelineIdentity>()
  const html = authors
    .map((author, i) => {
      const id = String(i + 1)

      identities.set(id, {
        id,
        author,
        quote: i === 7,
        parent: i === 0 || i === 6 ? undefined : i === 2 ? '2' : '1',
      })

      return `<article><div><a href="https://x.com/${author}/status/${id}"><time></time></a><div data-testid="tweetText">${i === 7 ? 'hello' : 'Free'}</div><div data-testid="quoteTweet"><div data-testid="tweetText">free</div></div></div></article>`
    })
    .join('')
  const { document } = parseHTML(
    `<html><head></head><body>${html}</body></html>`,
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', new URL('https://x.com/root/status/1'))
  vi.stubGlobal('getComputedStyle', () => ({
    visibility: 'visible',
  }))
  const { ctx } = createContentScriptContext()
  const scope = effectScope()
  const preferences = shallowRef(
    v.parse(ReadingSchema, {
      replies: true,
      filter: {
        ...DEFAULT_KEYWORD_FILTER,
        allow: ['Allowed'],
        rules: [rule, rule],
      },
    }),
  )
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
  let account = { viewerId: '10', handle: 'Viewer' }
  const controls = scope.run(() =>
    observeReplies(ctx, page, () => account, identities, {
      preferences,
      isReady: shallowRef(true),
      hasError: shallowRef(false),
      save: vi.fn(),
    }),
  )!
  const nodes = [...document.querySelectorAll('article')]

  nodes[2]!.querySelector('[data-testid="tweetText"]')!.outerHTML =
    '<div dir="auto" lang="en"><span id="_r_41_-text">Free</span></div>'
  scan()
  const collapsed = () => nodes.filter(node => !canRecord(node))

  expect(collapsed()).toEqual(nodes.slice(1, 3))
  expect(document.querySelectorAll('.xtk-reply')).toHaveLength(2)
  nodes[1]!.querySelector('button')!.click()
  scan()
  expect(collapsed()).toEqual([nodes[2]])
  controls.toggle()
  expect(collapsed()).toHaveLength(0)
  account = { viewerId: '11', handle: 'nested' }
  scan()
  expect(collapsed()).toEqual([nodes[1], nodes[4]])
  nodes[1]!.querySelector('[data-testid="tweetText"]')!.textContent = 'hello'
  scan()
  expect(collapsed()).toEqual([nodes[4]])
  vi.stubGlobal('location', new URL('https://x.com/home'))
  scan()
  expect(collapsed()).toHaveLength(0)
  vi.stubGlobal('location', new URL('https://x.com/root/status/1'))
  scan()
  expect(controls.count.value).toBe(1)
  preferences.value = { ...preferences.value, replies: false }
  await nextTick()
  expect(collapsed()).toHaveLength(0)
  expect(document.querySelector('.xtk-reply')).toBeNull()
  scope.stop()
})
