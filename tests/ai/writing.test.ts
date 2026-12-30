import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import { findLanguages } from '~/features/ai/client'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { LANGUAGES } from '~/features/ai/constants/regions'
import {
  findCommand,
  getRefinement,
  selectContext,
} from '~/features/ai/utils/actions'
import { buildDraft, getWeight, readDraft } from '~/features/ai/utils/draft'
import { readContext } from '~/features/ai/utils/editor'
import {
  buildPrompt,
  createPreferences,
  createSettings,
  detectLanguage,
  getRegion,
  resolveLanguage,
  resolveSettings,
} from '~/features/ai/utils/model'

vi.mock('#imports', () => ({
  browser: {},
}))

const direct = { text: 'Hello', id: '1', language: 'en' }
const parent = { text: '猫', id: '2', language: 'ja' }
const context = {
  mode: ASSISTANT_MODES.rewrite,
  scope: 'custom',
  input: 'PRIVATE',
  chain: [direct, parent],
  thread: [direct, parent],
  selected: [1],
  included: ['2'],
  quoted: '',
}

test('reading ignores drafts, excludes unchecked posts, and sends only explicitly requested quotes', () => {
  expect(selectContext({ ...context, mode: ASSISTANT_MODES.summary })).toEqual({
    post: 'Hello',
    postLanguage: 'en',
    input: '',
    conversation: ['猫'],
    quotedPost: '',
  })
  expect(
    selectContext({ ...context, mode: ASSISTANT_MODES.translate }).conversation,
  ).toEqual([])
  expect(
    selectContext({ ...context, mode: ASSISTANT_MODES.summary, included: [] })
      .conversation,
  ).toEqual([])
  expect(selectContext(context)).toMatchObject({
    post: '',
    input: 'PRIVATE',
    conversation: ['猫'],
  })
  expect(
    selectContext({ ...context, scope: 'input', quoted: 'quote' }),
  ).toMatchObject({ post: '', conversation: [], quotedPost: '' })
  expect(
    selectContext({ ...context, scope: 'post', quoted: 'quote' }),
  ).toMatchObject({ post: 'Hello', conversation: [], quotedPost: 'quote' })
})

test('weighted budget accounts for emoji sequences, CJK, shortened URLs and unselected text', () => {
  expect(getWeight('hello 世界')).toBe(10)
  expect(getWeight('👨‍👩‍👧‍👦')).toBe(2)
  expect(getWeight('https://example.com/a/very/long/path')).toBe(23)
  expect(
    getWeight(
      buildDraft('hello', { prefix: '你好', suffix: '世界', text: '旧' }),
    ),
  ).toBe(13)
  expect(getWeight('字'.repeat(141))).toBeGreaterThan(280)
})

test('legacy settings gain separate arrays and regional preferences without changing the old default', () => {
  const settings = createSettings()

  settings.defaults.language = 'ja'
  settings.accounts.push({ account: 'alice', preferences: createPreferences() })
  const restored = resolveSettings(
    JSON.parse(
      JSON.stringify(settings, (key, value) =>
        ['regions', 'bindings', 'vocabulary'].includes(key) ? undefined : value,
      ),
    ),
  )

  restored.defaults.regions['en'] = 'en-GB'
  expect(restored.defaults.language).toBe('ja')
  expect(getRegion(restored.defaults, 'en')).toBe('en-GB')
  expect(getRegion(restored.defaults, 'ja')).toBe('')
  expect(getRegion(restored.defaults, 'en-US')).toBe('')
  expect(restored.accounts[0]?.preferences.regions).toEqual({})
  expect(restored.defaults.vocabulary).toEqual([])
})

test('language selection ignores unknown metadata and respects a dominant script in mixed text', () => {
  expect(detectLanguage('This is mostly English, with one か')).toBe('en')
  expect(detectLanguage('¡Hola!')).toBe('es')
  expect(detectLanguage('Bonjour !')).toBe('fr')
  expect(
    resolveLanguage(createPreferences(), [
      { ...direct, text: '🎬', language: 'und' },
      parent,
    ]).target,
  ).toBe('ja')
})

test('per-account keyboard overrides preserve IME and native publish combinations', () => {
  const prefs = createPreferences()

  prefs.bindings = { generate: 'Alt+J' }
  const event = {
    altKey: true,
    key: '∆',
    code: 'KeyJ',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
  }

  expect(findCommand(event, prefs)).toBe('generate')

  for (const key of ['ctrlKey', 'metaKey', 'isComposing', 'defaultPrevented']) {
    expect(findCommand({ ...event, [key]: true }, prefs)).toBeUndefined()
  }

  expect(
    findCommand(
      { ...event, code: 'Enter', key: 'Enter', shiftKey: true },
      prefs,
    ),
  ).toBe('regenerate')
  expect(findCommand(event, { ...prefs, shortcuts: false })).toBeUndefined()
})

test('the request carries only matching terms, selected explanations and explicit refinement text', () => {
  const prefs = createPreferences()

  prefs.annotations = ['tone']
  prefs.vocabulary = [
    { term: 'Vue', rule: 'preserve', translation: '' },
    { term: 'private project', rule: 'fixed', translation: 'hidden' },
  ]
  const data = JSON.parse(
    buildPrompt(prefs, {
      ...selectContext(context),
      input: 'Vue',
      targetLanguage: 'en',
      profile: '',
      instruction: '',
      task: ASSISTANT_MODES.rewrite,
      previous: 'A',
      refinement: getRefinement('custom', 'Two short sentences'),
      locale: 'zh-CN',
      maxLength: 65,
    }),
  )

  expect(data.vocabulary).toEqual([
    { term: 'Vue', rule: 'preserve', translation: 'Vue' },
  ])
  expect(data.annotations).toEqual(['tone'])
  expect(data.refinement).toBe('Two short sentences')
  expect(data.maxLength).toBe(65)
  expect(getRefinement('noEmoji', '')).toContain('emoji')
})

test('quote composers do not inherit the unrelated status behind a dialog', () => {
  const { document } = parseHTML(
    '<html><body><article><a href="https://x.com/a/status/100"><time></time></a><div data-testid="tweetText">unrelated</div></article><div role="dialog"><div data-testid="quoteTweet"><div data-testid="tweetText" lang="ko">좋아요</div></div><div contenteditable="true"><div>a</div><div>b</div></div></div></body></html>',
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', new URL('https://x.com/a/status/100'))
  const editor = document.querySelector<HTMLElement>('[contenteditable]')!

  expect(readDraft(editor)).toBe('a\nb')
  const result = readContext(editor, new Map())

  expect(result.composition).toBe('quote')
  expect(result.chain[0]).toMatchObject({ text: '좋아요', language: 'ko' })
})

test('media viewers resolve the route post ahead of other rendered replies and support article bodies', () => {
  const { document } = parseHTML(
    '<html><body><div role="dialog"><article><a href="https://x.com/a/status/2"><time></time></a><div data-testid="twitterArticleReadView" lang="ja">記事</div></article><article><a href="https://x.com/a/status/3"><time></time></a><div data-testid="tweetText">another reply</div></article><div contenteditable="true"></div></div></body></html>',
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', new URL('https://x.com/a/status/2/photo/1'))
  const editor = document.querySelector<HTMLElement>('[contenteditable]')!

  expect(readContext(editor, new Map()).chain[0]).toMatchObject({
    id: '2',
    text: '記事',
    language: 'ja',
  })
})

test('language search ranks exact tags first and accepts native and Chinese names', () => {
  expect(findLanguages('IT', LANGUAGES)[0]).toBe('it')
  expect(findLanguages('日本語', LANGUAGES)).toContain('ja')
  expect(findLanguages('繁體中文', LANGUAGES)).toContain('zh-TW')
  expect(findLanguages('简体中文', LANGUAGES)).toContain('zh-CN')
  expect(
    findLanguages('test', ['test custom', 'test custom', 'constructor']),
  ).toEqual(['test custom'])
})

test('emoji and media links ignore incidental language metadata before checking visible parents', () => {
  const prefs = createPreferences()

  prefs.fallback = 'fr'
  const media = { ...direct, text: '@name 🎬 https://t.co/video' }

  expect(resolveLanguage(prefs, [media, parent])).toEqual({
    target: 'ja',
    fallback: false,
  })
  expect(resolveLanguage(prefs, [media])).toEqual({
    target: 'fr',
    fallback: true,
  })
})
