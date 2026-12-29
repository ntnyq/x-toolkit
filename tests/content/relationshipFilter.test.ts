import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import {
  createListSession,
  findUserList,
  getListKey,
} from '~/features/relationships/utils/list'
import type { Relationship } from '~/features/relationships/utils/model'

function row(handle: string, id: string) {
  return `<div data-testid="cellInnerDiv"><button data-testid="UserCell" data-user-id="${id}"><a href="/${handle}" data-testid="UserAvatar-Container-${handle}">@${handle}</a><a href="/unrelated">@unrelated</a></button></div>`
}

function setup() {
  const { window } = parseHTML(`<html><body><main>
 <div data-testid="primaryColumn">
 <section role="region">${row('alice', '1')}${row('bob', '2')}${row('carol', '3')}${row('eva', '4')}${row('unknown', '5')}</section>
 <article>${row('alice', '1')}</article><div role="dialog">${row('bob', '2')}</div>
 </div>
 <aside>${row('alice', '1')}</aside></main></body></html>`)

  vi.stubGlobal('document', window.document)
  vi.stubGlobal('HTMLElement', window.HTMLElement)
  const users = new Map<string, Relationship>()

  for (const [handle, id, following, followedBy] of [
    ['alice', '1', true, true],
    ['bob', '2', true, false],
    ['carol', '3', false, true],
    ['eva', '4', false, false],
  ] as const) {
    users.set(handle, { id, handle, following, followedBy, at: Date.now() })
  }

  const session = createListSession(users)
  const list = findUserList()!
  const visible = () =>
    list.rows
      .filter(el => !Object.hasOwn(el.dataset, 'xtkRelationshipHidden'))
      .map(el => el.dataset['userId'])

  return {
    session,
    list,
    visible,
    users,
  }
}

test('scopes filters to follow lists and resets between different lists or People queries', () => {
  const key = (path: string) => getListKey(new URL(path, 'https://x.com'))

  expect(key('/Alice/following/')).toBe('/alice/following')
  expect(key('/alice/followers')).not.toBe(key('/alice/following'))
  expect(key('/alice/verified_followers')).toBeTruthy()
  expect(key('/search?q=a&f=user')).not.toBe(key('/search?f=user&q=b'))
  expect(key('/search?f=user&q=a&src=typed_query')).toBe(
    key('/search?q=a&f=user'),
  )

  for (const path of [
    '/home',
    '/alice',
    '/alice/status/1',
    '/search?q=a',
    '/search?q=a&f=live',
    '/i/messages',
  ]) {
    expect(key(path)).toBe('')
  }
})

test('shows mutually exclusive viewer-relative directions and restores native rows exactly', () => {
  const { session, list, visible } = setup()
  const original = document.body.innerHTML

  expect(list.anchor.tagName).toBe('SECTION')
  expect(session.apply(list.rows, 'mutual')).toEqual({
    all: 5,
    mutual: 1,
    outgoing: 1,
    incoming: 1,
  })
  expect(visible()).toEqual(['1'])
  expect(
    document.querySelectorAll('[data-xtk-relationship-hidden]'),
  ).toHaveLength(4)
  session.apply(list.rows, 'outgoing')
  expect(visible()).toEqual(['2'])
  session.apply(list.rows, 'incoming')
  expect(visible()).toEqual(['3'])
  session.apply(list.rows, 'all')
  expect(visible()).toHaveLength(5)
  expect(document.body.innerHTML).toBe(original)
})

test('updates on delayed observations, follows, recycled nodes and removal', () => {
  const { session, list, visible, users } = setup()

  session.apply(list.rows, 'outgoing')
  users.get('bob')!.following = false
  expect(session.apply(list.rows, 'outgoing').outgoing).toBe(0)
  expect(visible()).toEqual([])
  list.anchor.insertAdjacentHTML('beforeend', row('newuser', '6'))
  const next = findUserList()!

  expect(session.apply(next.rows, 'outgoing').all).toBe(6)
  users.set('newuser', {
    handle: 'newuser',
    id: '6',
    following: true,
    followedBy: false,
    at: Date.now(),
  })
  expect(session.apply(next.rows, 'outgoing').outgoing).toBe(1)
  next.rows[5]!.dataset['userId'] = '7'
  expect(session.apply(next.rows, 'outgoing').outgoing).toBe(0)
  const removed = next.rows[0]!

  removed.remove()
  session.apply(findUserList()!.rows, 'outgoing')
  expect(Object.hasOwn(removed.dataset, 'xtkRelationshipHidden')).toBe(false)
  session.clear()
  expect(document.querySelector('[data-xtk-relationship-hidden]')).toBeNull()
})

test('matches redesigned list rows by their avatar link without changing sidebars', () => {
  const { session } = setup()

  document.querySelector('main')!.innerHTML =
    `<div id="urt:following"><ul><li><a href="/Bob"><div class="x-avatar"></div></a></li></ul></div><aside>${row(
      'bob',
      '2',
    )}</aside>`
  const list = findUserList()!

  expect(session.apply(list.rows, 'incoming')).toEqual({
    all: 1,
    mutual: 0,
    outgoing: 1,
    incoming: 0,
  })
  expect(
    document.querySelector('aside [data-xtk-relationship-hidden]'),
  ).toBeNull()
})
