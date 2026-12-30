import { parseHTML } from 'linkedom'
import { beforeEach, expect, test, vi } from 'vitest'
import { createCardSource } from '~/entrypoints/content/postCard'
import {
  observeShareMenu,
  readShareLinks,
} from '~/entrypoints/content/shareMenu'
import { buildShareLinks } from '~/features/sharing/utils'
import { createContentScriptContext } from '../helpers/contentScript'
import { stubGlobals } from '../helpers/globals'

beforeEach(() => {
  vi.stubGlobal('location', new URL('https://x.com/owner/status/123'))
})

test('formats an outer post without copying query strings, fragments, media indexes or quoted content', () => {
  const { document } = parseHTML(`<article>
    <div data-testid="quoteTweet"><a href="https://x.com/quote/status/4"><time></time></a></div>
    <a href="https://mobile.twitter.com/Some_user/status/1888888888888888880/photo/2?s=20&amp;t=tracking#fragment"><time></time></a>
    <p>](https://example.org) [</p>
  </article>`)

  expect(readShareLinks(document.querySelector('article')!)).toEqual({
    clean: 'https://x.com/Some_user/status/1888888888888888880',
    markdown:
      '[@Some_user](https://x.com/Some_user/status/1888888888888888880)',
    fx: 'https://fxtwitter.com/Some_user/status/1888888888888888880',
    vx: 'https://vxtwitter.com/Some_user/status/1888888888888888880',
  })
})

test('uses wrapper and detail permalinks and rejects foreign and quoted-only targets', () => {
  const { document } =
    parseHTML(`<div role="link" data-href="/owner/status/121?ref=abc">
    <article>
      <a aria-current="page" href="https://x.com/i/web/status/123">Now</a>
      <a href="https://x.com.example.org/name/status/123"><time></time></a>
      <div data-slot="embedded-tweet-frame"><a href="https://x.com/name/status/5/video/1"></a></div>
    </article>
  </div>`)
  const article = document.querySelector('article')!

  expect(readShareLinks(article)?.clean).toBe('https://x.com/owner/status/121')
  delete article.parentElement!.dataset['href']
  expect(readShareLinks(article)?.markdown).toBe(
    '[X · 123](https://x.com/i/status/123)',
  )
  article.querySelector('[aria-current]')!.remove()
  expect(readShareLinks(article)).toBeUndefined()
})

test('excludes replay identifiers and drops unsafe handles from all formats', () => {
  for (const id of [
    'broadcast-123',
    '1?lang=en',
    '123/../45',
    '3'.repeat(26),
    '',
  ]) {
    expect(buildShareLinks(id)).toBeUndefined()
  }

  for (const author of [
    undefined,
    'i',
    'evil](url)',
    'bad\nname',
    'a'.repeat(31),
  ]) {
    expect(buildShareLinks('123', author)).toEqual({
      clean: 'https://x.com/i/status/123',
      markdown: '[X · 123](https://x.com/i/status/123)',
      fx: 'https://fxtwitter.com/i/status/123',
      vx: 'https://vxtwitter.com/i/status/123',
    })
  }
})

function setup() {
  const { document, window } = parseHTML(`<html><body><article>
    <a href="https://x.com/owner/status/123"><time></time></a>
    <button data-testid="caret" id="more"></button>
  </article><div role="menu" id="earlier"></div></body></html>`)

  stubGlobals({ document, window, Element: window.Element })
  const { ctx, invalidate, events } = createContentScriptContext()
  const listen = vi.spyOn(ctx, 'addEventListener')
  let scan = () => {}
  const { selected, openCard, shareLink } = observeShareMenu(ctx, {
    observe(callback) {
      scan = () => callback([])

      return () => {}
    },
  })
  const handler = listen.mock.calls.find(([, type]) => type === 'click')![2]
  const trigger = document.querySelector('#more')!

  function open(isTrusted = true) {
    if (typeof handler === 'function') {
      handler(
        Object.assign(new window.Event('click'), {
          target: trigger,
          isTrusted,
        }),
      )
    }
  }

  function addMenu() {
    const menu = document.createElement('div')

    menu.setAttribute('role', 'menu')
    document.body.append(menu)
    scan()

    return menu
  }

  return {
    document,
    window,
    open,
    scan,
    addMenu,
    openCard,
    shareLink,
    invalidate,
    events,
    selected,
  }
}

test('only attaches one pair of actions to the newly opened post menu and rechecks the article before sharing', () => {
  const { document, window, open, scan, addMenu, selected, invalidate } =
    setup()

  open(false)
  expect(addMenu().children).toHaveLength(0)
  open()
  const menu = addMenu()

  scan()
  expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(2)
  const item = menu.querySelector('button')!

  item.click()
  expect(selected.value).toBeUndefined()
  document.querySelector('a')!.href = 'https://x.com/new/status/321'
  item.dispatchEvent(
    Object.assign(new window.Event('click'), { isTrusted: true }),
  )
  expect(selected.value).toBeUndefined()
  open()
  const next = addMenu()

  next
    .querySelector('button')!
    .dispatchEvent(
      Object.assign(new window.Event('click'), { isTrusted: true }),
    )
  expect(selected.value?.clean).toBe('https://x.com/new/status/321')
  open()
  addMenu()
  invalidate()
  expect(document.querySelector('[role="menuitem"]')).toBeNull()
})

test('matches an already expanded redesigned menu by its trigger and closes it on selection', () => {
  const { document, window, open, selected, addMenu } = setup()
  const trigger = document.querySelector<HTMLElement>('#more')!

  trigger.dataset['slot'] = 'xds-menu-trigger'
  delete trigger.dataset['testid']
  trigger.innerHTML = '<svg><use href="#icon-more-dots-hor"/></svg>'
  trigger.setAttribute('aria-expanded', 'true')
  const close = vi.fn()

  trigger.addEventListener('click', close)
  const menu = addMenu()

  menu.setAttribute('aria-labelledby', 'more')
  open()
  expect(document.querySelector('#earlier button')).toBeNull()
  menu
    .querySelector('button')!
    .dispatchEvent(
      Object.assign(new window.Event('click'), { isTrusted: true }),
    )
  expect(close).toHaveBeenCalledOnce()
  expect(selected.value?.clean).toBe('https://x.com/owner/status/123')
})

test('drops expired menu requests before an unrelated menu opens', () => {
  const { open, addMenu } = setup()

  open()
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
  expect(addMenu().children).toHaveLength(0)
})

test('freezes the visible post and its quote only on a trusted screenshot click', () => {
  const { document, window, open, addMenu, selected } = setup()
  const article = document.querySelector('article')!

  article.insertAdjacentHTML(
    'beforeend',
    '<div data-testid="tweetText">main<img alt="🌊"/></div><button data-testid="like">0</button><div data-testid="quoteTweet"><div data-testid="tweetText">quote</div><button data-testid="like">3</button></div>',
  )
  open()
  const screenshot = addMenu().querySelectorAll('button')[1]!

  screenshot.click()
  expect(selected.value).toBeUndefined()
  screenshot.dispatchEvent(
    Object.assign(new window.Event('click'), { isTrusted: true }),
  )
  article.remove()
  expect(selected.value?.card?.current).toMatchObject({
    id: '123',
    text: 'main🌊',
    author: 'owner',
    stats: [undefined, undefined, '0'],
    quote: { text: 'quote' },
  })
})

test('retains the screenshot while downloading blobs and drops it on route changes', () => {
  const { window, selected, open, addMenu, events } = setup()

  open()
  addMenu()
    .querySelectorAll('button')[1]!
    .dispatchEvent(
      Object.assign(new window.Event('click'), { isTrusted: true }),
    )
  events.dispatchEvent(
    Object.assign(new Event('wxt:locationchange'), {
      newUrl: new URL('blob:https://x.com/local'),
    }),
  )
  expect(selected.value?.card?.current.id).toBe('123')
  events.dispatchEvent(
    Object.assign(new Event('wxt:locationchange'), {
      newUrl: new URL('https://x.com/test/status/456'),
    }),
  )
  expect(selected.value).toBeUndefined()
})

test('only includes branches descending from the selected post with verified reply authors', () => {
  const { document } = setup()
  const posts = new Map(
    [
      ['120', '', '1'],
      ['123', '120', '1'],
      ['124', '123', '1'],
      ['125', '123', '1'],
      ['126', '123', '2'],
      ['127', '120', '1'],
    ].map(([id = '', parent, authorId]) => [
      id,
      { id, parent, authorId, text: id, tags: [], note: false, partial: false },
    ]),
  )
  const source = createCardSource(
    document.querySelector('article')!,
    '123',
    posts,
  )

  expect(source.paths.map(path => path.map(post => post.id))).toEqual([
    ['120', '123', '124'],
    ['120', '123', '125'],
  ])
  expect(source.paths[1]?.[1]).toBe(source.current)
})

test('reads the redesigned author, localized timestamp and public counts without mixing in the quote', () => {
  const { document, window } = parseHTML(`<article>
  <a href="/owner"><img src="https://pbs.twimg.com/profile_images/1/avatar.jpg"></a>
  <a href="/owner"><span>Display Name</span></a><a href="/brand">Brand</a><a href="/owner">@owner</a>
  <div data-testid="tweetText"><a href="/mention">@mention</a></div>
  <div data-slot="embedded-tweet-frame">
    <a href="/other">Quoted Name</a><a href="/other">@other</a>
    <time datetime="2001-01-01"></time>
    <button data-testid="reply">99</button>
  </div>
  <a aria-current="page" href="/owner/status/123">4:50 AM · Mar 22, 2006</a>
  <div role="group">
    <button><svg><use href="#icon-reply"/></svg>19K</button>
    <button aria-label="0 reposts"><svg><use href="#icon-repost"/></svg></button>
    <button><svg><use href="#icon-heart"/></svg>326K</button>
    <button><svg><use href="#icon-bookmark"/></svg>25K</button>
  </div>
 </article>`)

  stubGlobals({ document, window, Element: window.Element })
  const article = document.querySelector('article')!
  const { current } = createCardSource(article, '123')

  expect(current).toMatchObject({
    name: 'Display Name',
    author: 'owner',
    dateLabel: '4:50 AM · Mar 22, 2006',
    stats: ['19K', '0', '326K'],
    quote: { author: 'other', name: 'Quoted Name' },
  })
  const time = article.querySelector('[aria-current]')!

  time.removeAttribute('aria-current')
  time.id = 'row-time'
  expect(createCardSource(article, '123').current.dateLabel).toBe(
    '4:50 AM · Mar 22, 2006',
  )
  time.setAttribute('href', '/other/status/456')
  expect(createCardSource(article, '123').current.dateLabel).toBeUndefined()
})

test('reads embedded quotes without reader data and removes only the captured quote permalink', () => {
  const { document, window } = parseHTML(`<article>
    <div data-slot="embedded-tweet-frame"><article>
      <a href="/writer/status/456"></a>
      <div dir="auto" class="text-body font-semibold">Writer</div>
      <div dir="auto" lang="en" class="whitespace-pre-wrap"><span>Quoted text</span></div>
    </article></div>
  </article>`)

  stubGlobals({ document, window, Element: window.Element })
  const article = document.querySelector('article')!
  const quote = { author: 'writer', name: 'Writer', text: 'Quoted text' }

  expect(createCardSource(article, '123').current).toMatchObject({
    text: '',
    quote,
  })
  const quoteUrl = 'https://t.co/Ab1'
  const cached = (text: string) =>
    createCardSource(
      article,
      '123',
      new Map([
        [
          '123',
          {
            id: '123',
            quote: '456',
            quoteUrl,
            text,
            tags: [],
            note: false,
            partial: false,
          },
        ],
      ]),
    ).current

  expect(cached(quoteUrl)).toMatchObject({ text: '', quote })
  expect(cached(`See https://t.co/Other\n${quoteUrl}`).text).toBe(
    'See https://t.co/Other',
  )
  expect(cached('https://t.co/Other').text).toBe('https://t.co/Other')
})

test('the bar creates a text card only for the original connected post on a trusted click', () => {
  const { document, openCard, selected } = setup()
  const article = document.querySelector('article')!

  article.insertAdjacentHTML(
    'beforeend',
    '<div data-testid="tweetText">Text only</div>',
  )
  const trusted = { isTrusted: true }

  openCard(article, '123', { isTrusted: false })
  expect(selected.value).toBeUndefined()
  openCard(article, '321', trusted)
  expect(selected.value).toBeUndefined()
  openCard(article, '123', trusted)
  expect(selected.value?.card?.current).toMatchObject({
    id: '123',
    text: 'Text only',
    author: 'owner',
  })
  selected.value = undefined
  article.remove()
  openCard(article, '123', trusted)
  expect(selected.value).toBeUndefined()
})

test('copies the requested format for trusted activations and falls back to the chooser', async () => {
  const { document, shareLink, selected, invalidate } = setup()
  const article = document.querySelector('article')!
  const writeText = vi.fn()

  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const event = { isTrusted: true }

  await shareLink(article, '123', { isTrusted: false }, 'clean')
  await shareLink(article, '124', event, 'clean')
  expect(writeText).not.toHaveBeenCalled()
  expect(await shareLink(article, '123', event, 'fx')).toBe(true)
  expect(writeText).toHaveBeenCalledWith(
    'https://fxtwitter.com/owner/status/123',
  )
  expect(selected.value).toBeUndefined()
  await shareLink(article, '123', event)
  expect(selected.value).toEqual(buildShareLinks('123', 'owner'))
  selected.value = undefined
  writeText.mockRejectedValueOnce(new Error('denied'))
  await shareLink(article, '123', event, 'clean')
  expect(selected.value).toEqual(buildShareLinks('123', 'owner'))
  invalidate()
})

test('keeps the author avatar in share cards when the profile link has a link role', () => {
  const avatar = 'https://pbs.twimg.com/profile_images/1/avatar_normal.jpg'
  const { document, window } = parseHTML(`<article>
    <a href="/owner" role="link"><div class="x-avatar"><img src="${avatar}"></div></a>
    <a href="/owner">Display Name</a><a href="/owner">@owner</a>
    <div data-slot="embedded-tweet-frame"><img src="https://pbs.twimg.com/profile_images/2/other.jpg"></div>
  </article>`)

  stubGlobals({ document, window, Element: window.Element })
  const { current } = createCardSource(
    document.querySelector('article')!,
    '123',
  )

  expect(current.author).toBe('owner')
  expect(current.avatar).toBe(avatar)
})

test('reads background and SVG avatars separately for the post and quote', () => {
  const owner = 'https://pbs.twimg.com/profile_images/1/owner.jpg'
  const other = 'https://pbs.twimg.com/profile_images/2/other.jpg'
  const { document, window } = parseHTML(`<article>
    <div class="x-avatar" style="background-image:url('${owner}')"></div>
    <div data-slot="embedded-tweet-frame">
      <div class="x-avatar"><svg><image href="${other}"/></svg></div>
    </div>
  </article>`)

  stubGlobals({ document, window, Element: window.Element })
  const article = document.querySelector('article')!

  expect(createCardSource(article, '123').current).toMatchObject({
    avatar: owner,
    quote: { avatar: other },
  })
  article.querySelector('.x-avatar')!.remove()
  expect(createCardSource(article, '123').current.avatar).toBeUndefined()
})
