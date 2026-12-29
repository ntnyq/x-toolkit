import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import {
  findExcerptRange,
  readDraft,
  readExcerpt,
  replaceDraft,
} from '~/features/ai/utils/draft'
import { readContext } from '~/features/ai/utils/editor'
import { EDITORS, findToolbar } from '~/utils/ui/composer'
import type { ReaderPost } from '~/features/reader/utils/posts'

vi.mock('#imports', () => ({
  browser: {},
}))

function setup(body = '', search = '', inside = '') {
  const { document } = parseHTML(
    `<html lang="ja"><body><textarea></textarea><div role="dialog" data-composer="v2">${body}<div data-compose-post-id="post-0"><textarea aria-autocomplete="list"></textarea>${inside}</div><div id="actions"><div data-truncated-list></div></div></div></body></html>`,
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', new URL(`https://x.com/compose/post${search}`))

  return {
    document,
    editor: document.querySelector<HTMLTextAreaElement>(EDITORS)!,
  }
}

test('public composer discovery excludes unrelated fields and locates the shared toolbar', () => {
  const { document, editor } = setup()

  expect(document.querySelectorAll(EDITORS)).toHaveLength(1)
  expect(findToolbar(editor)?.id).toBe('actions')
  expect(readContext(editor, new Map()).composition).toBe('post')
})

test('textarea selection uses current value and preserves surrounding lines on repeated edits', () => {
  const { document, editor } = setup()

  editor.value = '🧩\n测试\nEnd'
  Object.assign(editor, {
    selectionStart: 3,
    selectionEnd: 5,
    setSelectionRange: vi.fn(),
  })
  const selection = readExcerpt(editor)!

  expect(selection).toEqual({ prefix: '🧩\n', text: '测试', suffix: '\nEnd' })
  const insert = vi.fn(() => {
    editor.value = '🧩\nExample\nEnd'

    return true
  })

  Object.assign(document, { execCommand: insert })
  expect(
    replaceDraft(editor, 'Example', findExcerptRange(editor, selection)),
  ).toBe(true)
  expect(editor.setSelectionRange).toHaveBeenCalledWith(3, 5)
  expect(insert).toHaveBeenCalledWith('insertText', false, 'Example')
  expect(readDraft(editor)).toBe(editor.value)
  expect(findExcerptRange(editor, selection)).toEqual({ start: 3, end: 10 })
  editor.value = 'Edited'
  expect(findExcerptRange(editor, selection)).toBeUndefined()
  editor.remove()
  expect(replaceDraft(editor, 'Test')).toBe(false)
})

test('short untagged direct replies never inherit the interface or embedded post language', () => {
  const { editor } = setup(
    '<div dir="auto" class="whitespace-pre-wrap">lol</div><article><div dir="auto" class="whitespace-pre-wrap" lang="ko">인용</div></article>',
    '?in_reply_to=123',
  )

  expect(readContext(editor, new Map())).toMatchObject({
    composition: 'reply',
    chain: [{ id: '123', text: 'lol', language: '' }],
    quoted: '인용',
  })
})

test('an embedded preview inside a composer row is the target of quote writing', () => {
  const { editor } = setup(
    '',
    '',
    '<article><div dir="auto" class="whitespace-pre-wrap" lang="ko">인용</div></article>',
  )

  expect(readContext(editor, new Map())).toMatchObject({
    composition: 'quote',
    chain: [{ id: '', text: '인용', language: 'ko' }],
    quoted: '',
  })
})

test('article text replaces short links and excludes style content and embedded previews', () => {
  const { document, editor } = setup()
  const article = document.createElement('article')

  article.innerHTML =
    '<div data-article-part="title">A study</div><div data-article-part="body"><style>.private{}</style><p>Visible</p></div><div data-slot="embedded-tweet-frame"><article><div class="font-article line-clamp-3" dir="auto">Other article</div></article></div>'
  const body = article.querySelector('[data-article-part="body"]')!

  Object.defineProperties(body, {
    innerText: { value: 'Visible' },
    getClientRects: { value: () => [{}] },
  })
  expect(readContext(editor, new Map(), article).chain[0]?.text).toBe(
    'A study\n\nVisible',
  )
  article.innerHTML =
    '<div dir="auto" class="font-article line-clamp-3">Title</div><div dir="auto" class="font-article line-clamp-2">Summary</div>'
  expect(readContext(editor, new Map(), article).chain[0]?.text).toBe(
    'Title\n\nSummary',
  )
})

test('a missing media target never borrows a visible comment or its quotation', () => {
  const { editor } = setup(
    '<article><a href="https://x.com/a/status/9"><time></time></a><div data-testid="tweetText" lang="ko">comment</div><div data-testid="quoteTweet"><div data-testid="tweetText">quote</div></div></article>',
  )

  for (const kind of ['video', 'photo']) {
    vi.stubGlobal('location', new URL(`https://x.com/a/status/42/${kind}/1`))
    expect(readContext(editor, new Map())).toMatchObject({
      composition: 'reply',
      chain: [{ id: '42', text: '', language: '' }],
      quoted: '',
    })
  }
})

test('standalone reply links use the original post even with a translated preview', () => {
  const { editor } = setup(
    '<div dir="auto" lang="zh" class="whitespace-pre-wrap">译文</div>',
    '?in_reply_to=123',
  )

  editor.closest('[role="dialog"]')!.removeAttribute('role')
  const posts = new Map([
    [
      '123',
      { id: '123', text: 'こんにちは', partial: false, note: false, tags: [] },
    ],
  ])

  expect(readContext(editor, posts).chain[0]).toEqual({
    id: '123',
    text: 'こんにちは',
    language: '',
  })
  expect(readContext(editor, new Map()).chain[0]?.text).toBe('译文')
})

test('custom context adds visible related posts without expanding the automatic two-parent scope', () => {
  const { editor, document } = setup('', '?in_reply_to=4')
  const posts = new Map<string, ReaderPost>(
    ['1', '2', '3', '4', '5', '6', '7', '8'].map((id, i) => {
      const article = document.createElement('article')

      article.innerHTML = `<a href="https://x.com/a/status/${id}"><time></time></a>`

      if (id === '6') {
        article.setAttribute('aria-hidden', 'true')
      }

      document.body.append(article)

      return [
        id,
        {
          id,
          conversation: id === '7' ? '7' : '1',
          quote: id === '4' ? '8' : undefined,
          parent: i ? String(i) : undefined,
          text: id,
          partial: false,
          note: false,
          tags: [],
        },
      ]
    }),
  )
  const result = readContext(editor, posts)

  expect(result.chain.map(p => p.id)).toEqual(['4', '3', '2'])
  expect(result.custom.map(p => p.id)).toEqual(['4', '3', '2', '1', '5'])
  expect(result.quoted).toBe('8')
})
