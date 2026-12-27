import { parseHTML } from 'linkedom'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  observeShareMenu,
  readShareLinks,
} from '~/entrypoints/content/shareMenu'
import { buildShareLinks } from '~/features/sharing/links'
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
  const { ctx, invalidate } = createContentScriptContext()
  const listen = vi.spyOn(ctx, 'addEventListener')
  let scan = () => {}
  const selected = observeShareMenu(ctx, {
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
    invalidate,
    selected,
  }
}

test('only attaches one action to the newly opened post menu and rechecks the article before sharing', () => {
  const { document, window, open, scan, addMenu, selected, invalidate } =
    setup()

  open(false)
  expect(addMenu().children).toHaveLength(0)
  open()
  const menu = addMenu()

  scan()
  expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(1)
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
