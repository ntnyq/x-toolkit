import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { expect, test } from 'vitest'
import {
  findPhoto,
  getPhotoUrl,
  PhotoRequestSchema,
} from '../../features/memes/utils/photo'

test('selects only the hovered gallery photo and retains the quoted post ID', () => {
  const { document } = parseHTML(`<article>
 <a href="https://x.com/test/status/1/photo/1"><img src="https://pbs.twimg.com/media/one.jpg"></a>
 <a href="https://x.com/test/status/1/photo/2"><img src="https://pbs.twimg.com/media/two?format=png&name=small&tracking=123"></a>
 <div data-testid="quoteTweet"><a href="https://x.com/quote/status/42/photo/1"><img src="https://pbs.twimg.com/media/quote.webp"></a></div>
 </article>`)
  const images = document.querySelectorAll('img')

  expect(findPhoto(images[1]!)).toMatchObject({
    postId: '1',
    url: 'https://pbs.twimg.com/media/two?format=png&name=orig',
  })
  expect(findPhoto(images[2]!)).toMatchObject({
    postId: '42',
    url: 'https://pbs.twimg.com/media/quote?format=webp&name=orig',
  })
})
test('resolves the new adjacent overlay and rejects ambiguous image containers', () => {
  const { document } = parseHTML(`<article>
 <div><div data-slot="xds-context-menu-trigger"><img src="https://pbs.twimg.com/media/one.jpg"></div></div>
 <a href="https://twitter.com/test/status/90/photo/1"></a>
 <a href="https://x.com/test/status/90/photo/2"><img src="https://pbs.twimg.com/media/one.jpg"><img src="https://pbs.twimg.com/media/two.jpg"></a>
 </article>`)
  const links = document.querySelectorAll('a')

  expect(findPhoto(links[0]!)?.postId).toBe('90')
  expect(findPhoto(document.querySelector('img')!)?.postId).toBe('90')
  expect(findPhoto(links[1]!)).toBeUndefined()
})
test('only accepts canonical post photos and rejects extra payload fields', () => {
  const photo = {
    type: 'save-meme',
    postId: '123',
    url: getPhotoUrl('https://pbs.twimg.com/media/abc.jpg'),
  }

  expect(v.is(PhotoRequestSchema, photo)).toBe(true)

  for (const change of [
    { postId: '-1' },
    { force: true },
    { url: `${photo.url}&x=1` },
    { url: 'https://pbs.twimg.com/profile_images/45/test.jpg' },
    { url: 'https://pbs.twimg.com/tweet_video_thumb/video.png' },
    { url: 'https://other.example/media/abc.jpg' },
    { url: 'http://pbs.twimg.com/media/abc.jpg' },
    { url: 'https://pbs.twimg.com/media/photo.gif' },
  ]) {
    expect(v.is(PhotoRequestSchema, { ...photo, ...change })).toBe(false)
  }
})

test('supports galleries beyond four photos and excludes invalid indexes', () => {
  const { document } = parseHTML(`<article>
    <a href="https://x.com/test/status/42/photo/9"><img src="https://pbs.twimg.com/media/nine.jpg"></a>
    <a href="https://x.com/test/status/42/photo/0"><img src="https://pbs.twimg.com/media/zero.jpg"></a>
  </article>`)
  const links = document.querySelectorAll('a')

  expect(findPhoto(links[0]!)?.postId).toBe('42')
  expect(findPhoto(links[1]!)).toBeUndefined()
})
