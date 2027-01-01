import { unzipSync } from 'fflate'
import { expect, test, vi } from 'vitest'
import { defineComponent, effectScope, h, reactive } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { MEDIA_KINDS } from '~/constants/media'
import { useCardPreview } from '~/features/post-card/composables/useCardPreview'
import { useCardTheme } from '~/features/post-card/composables/useCardTheme'
import { buildFilename, createArchive } from '~/features/post-card/utils/export'
import {
  createSettings,
  layoutCards,
  wrapText,
} from '~/features/post-card/utils/layout'
import { loadImages } from '~/features/post-card/utils/render'
import { stubGlobals } from '../helpers/globals'
import type { CardPost, Settings } from '~/features/post-card/types'

const measure = {
  font: '',
  measureText(value: string) {
    return {
      width: [...new Intl.Segmenter().segment(value)].length * 10,
    }
  },
}

function createPost(text: string): CardPost {
  return {
    id: '123',
    text,
    tags: [],
    partial: false,
    stats: [],
    media: [],
    name: 'Example',
    author: 'example',
    avatar: undefined,
    quote: undefined,
    dateLabel: undefined,
  }
}

function plan(post: CardPost, options: Partial<Settings> = {}) {
  return layoutCards(
    [post],
    { ...createSettings(), mode: 'pages', ratio: '1', ...options },
    new Map(),
    measure,
    'Missing',
  )
}

test('wraps links and emoji on whole graphemes without losing text', () => {
  const value = `https://example.com/${'👨‍👩‍👦é'.repeat(16)}`
  const rows = wrapText(createPost(value), 30, 21, measure).flat()

  expect(
    rows
      .flat()
      .map(span => span.text)
      .join(''),
  ).toBe(value)
  expect(
    rows.flat().every(span => span.width <= 30 && !span.text.startsWith('́')),
  ).toBe(true)
})

test('keeps exact fits unmarked and indicates omissions even with time hidden', () => {
  const post = createPost('a'.repeat(50 * 14))

  expect(plan(post, { mode: 'cut', date: false }).omitted).toBe('')
  post.text += 'a'
  const result = plan(post, { mode: 'cut', date: false })

  expect(result.omitted).toBe('text')
  expect(
    result.pages[0]!.items[0]!.block.rows.at(-1)![0]!.text.endsWith('…'),
  ).toBe(true)
  expect(result.pages[0]!.height).toBeLessThanOrEqual(640)
})

test('preserves text, quote continuations and page boundaries at every resolution', () => {
  const post = createPost('主'.repeat(1500))

  post.quote = createPost('引'.repeat(2100))

  for (const width of [800, 1200, 2000]) {
    const { pages } = plan(post, { width, author: false, avatar: false })

    expect(
      pages.every(page => page.height <= 640 && page.items.length > 0),
    ).toBe(true)
    const blocks = pages.flatMap(page => page.items.map(item => item.block))

    expect(blocks.some(block => block.quote && block.continued)).toBe(true)
    expect(
      blocks
        .flatMap(block => block.rows.flat())
        .map(span => span.text)
        .join(''),
    ).toBe(post.text + post.quote.text)
  }
})

test('keeps a media grid together and suppresses all hidden content', () => {
  const post = createPost('a'.repeat(50 * 10))

  post.media = [
    { kind: MEDIA_KINDS.photo, url: 'a' },
    { kind: MEDIA_KINDS.photo, url: 'b' },
  ]
  expect(plan(post, { mode: 'cut' }).omitted).toBe('media')
  const result = plan(post)

  expect(result.pages).toHaveLength(2)
  expect(result.pages[1]!.items[0]!.block.media).toHaveLength(2)
  post.text = ''
  expect(plan(post, { media: false }).pages[0]!.items).toHaveLength(0)
})

test('flags oversized full images and uses neutral sortable names', () => {
  expect(
    plan(createPost('a'.repeat(6000)), { mode: 'full', width: 2000 }).oversized,
  ).toBe(true)
  expect(buildFilename(0, 1)).toBe('post-card.png')
  expect(buildFilename(1, 120)).toBe('post-card-002.png')
})

test('moves English words, contractions and grouped numbers to the next line intact', () => {
  const text = 'most standard functions whether we’re using 4,000 characters.'
  const lines = wrapText(createPost(text), 120, 21, measure)
    .flat()
    .map(row => row.map(span => span.text).join(''))

  expect(lines.join('')).toBe(text)
  expect(lines.every(line => line.trimEnd().length <= 12)).toBe(true)

  for (const word of text.split(' ')) {
    expect(lines.some(line => line.includes(word))).toBe(true)
  }
})

test('allows grapheme breaks in long tokens alongside CJK and emoji', () => {
  const text = '你好🌊 hello abcdefghij'
  const lines = wrapText(createPost(text), 60, 21, measure)
    .flat()
    .map(row => row.map(span => span.text).join(''))

  expect(lines.join('')).toBe(text)
  expect(lines.some(line => line.includes('hello'))).toBe(true)
  expect(lines.every(line => [...line.trimEnd()].length <= 6)).toBe(true)
})

test('keeps each post’s metadata below its final paragraph and above the page number', () => {
  const post = createPost(
    Array.from({ length: 22 }, () => 'word '.repeat(16)).join('\n'),
  )

  post.dateLabel = '4:00 AM · Feb 9, 2023'
  post.stats = ['3.6K', '7.2K', '6.9K']
  const result = plan(post, { stats: true })

  expect(result.pages.length).toBeGreaterThan(1)

  for (const page of result.pages) {
    const last = page.items.at(-1)!

    expect(
      last.y + last.height + result.metaHeight(post) + 40 + result.inset * 2,
    ).toBe(page.height)
  }
})

test('loads only supported X artwork anonymously and reuses decoded bitmaps', async () => {
  const avatar = 'https://pbs.twimg.com/profile_images/12/photo.jpg'
  const media = 'https://pbs.twimg.com/media/example?format=jpg'
  const urls = new Set([avatar, media, 'https://example.org/media/foreign.jpg'])
  const fetch = vi.fn(async () => new Response('image'))
  const bitmap = { width: 64, height: 48, close: vi.fn() }
  const createImageBitmap = vi.fn(async () => bitmap)
  const images = new Map()
  const { signal } = new AbortController()

  stubGlobals({ fetch, createImageBitmap })
  await loadImages(urls, images, signal)
  await loadImages(urls, images, signal)
  expect(fetch).toHaveBeenCalledTimes(2)

  for (const url of [avatar, media]) {
    expect(fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }),
    )
    expect(images.get(url)).toBe(bitmap)
  }
})

test('disposes a late bitmap when the preview changes during decoding', async () => {
  const job = new AbortController()
  const images = new Map()
  const close = vi.fn()

  stubGlobals({
    fetch: async () => new Response('image'),
    async createImageBitmap() {
      job.abort()

      return {
        close,
      }
    },
  })
  await loadImages(
    new Set(['https://pbs.twimg.com/media/test.jpg']),
    images,
    job.signal,
  )
  expect(images.size).toBe(0)
  expect(close).toHaveBeenCalledOnce()
})

test('stores each PNG in reading order without using native transform streams', async () => {
  let page = 0
  const canvas = {
    toBlob(callback: BlobCallback) {
      callback(new Blob([new Uint8Array([137, 80, 78, 71, page])]))
    },
  }

  stubGlobals({
    document: { createElement: () => canvas },
    TransformStream: undefined,
  })
  const archive = await createArchive(
    2,
    (_, index) => {
      page = index
    },
    new AbortController().signal,
  )
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))

  expect(archive.type).toBe('application/zip')
  expect(Object.keys(files)).toEqual(['post-card-01.png', 'post-card-02.png'])
  expect(files['post-card-01.png']).toEqual(
    new Uint8Array([137, 80, 78, 71, 0]),
  )
  expect(files['post-card-02.png']).toEqual(
    new Uint8Array([137, 80, 78, 71, 1]),
  )
})

test('card preview resets the range across branches and keeps export disabled before encoding', async () => {
  const current = createPost('selected')
  const first = { ...createPost('first'), id: '1' }
  const last = { ...createPost('last'), id: '2' }
  const source = {
    current,
    paths: [
      [first, current],
      [first, current, last],
    ],
  }
  const component = defineComponent({
    setup() {
      const preview = useCardPreview({ source })

      expect(preview.posts.value).toEqual([current])
      preview.scope.value = 'thread'
      expect(preview.zoom.value).toBe('width')
      preview.first.value = '1'
      expect(preview.posts.value).toEqual([current])
      preview.branch.value = '1'
      expect(preview.posts.value).toEqual([first, current, last])
      expect(preview.position.value).toBe(1)
      expect(preview.isDisabled.value).toBe(true)
      preview.scope.value = 'single'
      expect(preview.zoom.value).toBe('fit')

      return () => h('div')
    },
  })

  await renderToString(h(component))
})

test('theme switches synchronously restore appearance without resetting dimensions', () => {
  const scope = effectScope()

  try {
    const options = reactive(createSettings())
    const theme = scope.run(() => useCardTheme(options))!

    options.width = 1500
    options.theme = '1'
    expect(options.dark).toBe(true)
    expect(options.shadow).toBe(true)
    options.radius = 2
    expect(theme.isAdjusted.value).toBe(true)
    theme.restoreStyle()
    expect(theme.isAdjusted.value).toBe(false)
    options.theme = '5'
    expect(options.shadow).toBe(false)
    expect(options.width).toBe(1500)
  } finally {
    scope.stop()
  }
})
