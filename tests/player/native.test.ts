import { expect, test } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  findPictureInPictureButton,
  findVideoIndex,
  isPlaybackSurface,
} from '../../features/player/utils/native'

test('matches blob players across X poster formats without losing gallery indices', () => {
  const image = 'https://pbs.twimg.com/amplify_video_thumb/123/img/abc'
  const video = {
    src: 'blob:https://x.com/id',
    currentSrc: '',
    poster: `${image}?format=webp&name=medium`,
  }
  const item = {
    kind: MEDIA_KINDS.video,
    variants: [],
    id: '13_123',
    hasHls: true,
    imageUrl: `${image}.jpg`,
  }
  const post = {
    id: '1234',
    text: '',
    media: [{ ...item, id: '13_999' }, item],
  }

  expect(findVideoIndex(video, post)).toBe(2)
  expect(
    findVideoIndex(video, { ...post, media: [item, item] }),
  ).toBeUndefined()
  expect(
    findVideoIndex(
      {
        ...video,
        poster: video.poster.replace('pbs.twimg.com', 'example.org'),
      },
      post,
    ),
  ).toBeUndefined()
  expect(
    findVideoIndex(video, {
      ...post,
      media: [{ ...item, unavailableReason: 'blocked' }],
    }),
  ).toBeUndefined()
})

test('only the full-size hidden playback surface forwards focus to the video', () => {
  const video = new EventTarget() as HTMLVideoElement
  const target = new EventTarget() as HTMLButtonElement

  Object.assign(video, {
    getBoundingClientRect() {
      return {
        width: 450,
        height: 385,
      }
    },
  })
  Object.assign(target, {
    matches: () => true,
    closest() {
      return {
        contains: () => true,
      }
    },
    getBoundingClientRect() {
      return {
        width: 450,
        height: 385,
      }
    },
  })
  expect(isPlaybackSurface(target, video)).toBe(true)
  Object.assign(target, {
    getBoundingClientRect() {
      return {
        width: 36,
        height: 36,
      }
    },
  })
  expect(isPlaybackSurface(target, video)).toBe(false)
  Object.assign(target, { matches: () => false })
  expect(isPlaybackSurface(target, video)).toBe(false)
})

test('uses the X picture-in-picture control only within a single video group', () => {
  const video = new EventTarget() as HTMLVideoElement
  const trigger = {
    getAttribute: () => 'Picture-in-Picture',
    querySelector: () => null,
  }
  const videos = [video]

  Object.assign(video, {
    closest() {
      return {
        querySelectorAll(selector: string) {
          return selector === 'video'
            ? videos
            : [
                { getAttribute: () => 'Settings', querySelector: () => null },
                trigger,
              ]
        },
      }
    },
  })
  expect(findPictureInPictureButton(video)).toBe(trigger)
  videos.push(video)
  expect(findPictureInPictureButton(video)).toBeUndefined()
})
