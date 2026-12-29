import { parseHTML } from 'linkedom'
import { afterEach, expect, test, vi } from 'vitest'
import { captureFocusedPost } from '~/entrypoints/content/commandPost'

afterEach(() => {
  vi.unstubAllGlobals()
})

function render(path = '/home') {
  vi.stubGlobal('location', new URL(`https://x.com${path}`))

  return parseHTML(`<html><body>
 <article><a href="https://x.com/first/status/11"><time></time></a></article>
 <article id="target"><a href="https://x.com/second/status/22"><time></time></a>
 <button id="control">Reply</button>
 <div data-testid="quoteTweet"><button id="quoted">Quote</button></div>
 </article></body></html>`).document
}

test('keeps the focused outer post through modal focus changes and rejects recycled rows', () => {
  const doc = render()
  const article = doc.querySelector('#target')!
  const read = captureFocusedPost(doc.querySelector('#control'), () => false)

  const link = article.querySelector('a')!

  link.setAttribute('role', 'link')
  expect(captureFocusedPost(link, () => false)?.()?.id).toBe('22')
  expect(read?.()?.id).toBe('22')
  doc.body.setAttribute('aria-hidden', 'true')
  expect(read?.()?.links.clean).toBe('https://x.com/second/status/22')
  article
    .querySelector('a')!
    .setAttribute('href', 'https://x.com/reused/status/33')
  expect(read?.()).toBeUndefined()
})
test('ignores absent focus, embedded quotes, hidden rows and private or detail routes', () => {
  const doc = render()

  expect(captureFocusedPost(doc.body, () => false)).toBeUndefined()
  expect(
    captureFocusedPost(doc.querySelector('#quoted'), () => false),
  ).toBeUndefined()
  expect(
    captureFocusedPost(doc.querySelector('#target'), () => true),
  ).toBeUndefined()

  for (const path of [
    '/messages/123',
    '/i/chat',
    '/first/status/11',
    '/first/status/11/photo/1',
    '/compose/post',
  ]) {
    expect(
      captureFocusedPost(render(path).querySelector('#control'), () => false),
    ).toBeUndefined()
  }
})
test('drops a timeline target after removal, cleanup or navigation', () => {
  for (const path of [
    '/search?q=x',
    '/first',
    '/i/lists/123',
    '/i/bookmarks',
  ]) {
    const doc = render(path)
    const article = doc.querySelector('#target')!
    let hidden = false
    const read = captureFocusedPost(article, () => hidden)

    expect(read?.()?.id).toBe('22')
    hidden = true
    expect(read?.()).toBeUndefined()
    hidden = false
    article.remove()
    expect(read?.()).toBeUndefined()
    doc.body.append(article)
    vi.stubGlobal('location', new URL('https://x.com/home'))
    expect(read?.()).toBeUndefined()
  }
})
