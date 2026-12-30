import { setImmediate } from 'node:timers/promises'
import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { createRuntimeMessaging } from '../helpers/runtimeMessaging'
import type { MediaPost } from '../../types/video'

test('limits visible HLS lookups to four and ignores replies after removal or disposal', async ({
  onTestFinished,
}) => {
  const posts = shallowRef<MediaPost[]>(
    Array.from({ length: 7 }, (_, index) => ({
      id: String(index + 1),
      text: '',
      media: [
        { id: 'video', kind: MEDIA_KINDS.video, hasHls: true, variants: [] },
      ],
    })),
  )
  const first = createDeferred<unknown>()
  const second = createDeferred<unknown>()
  const remaining = createDeferred<unknown>()
  const { browser, calls } = createRuntimeMessaging(message => {
    if (message['postId'] === '1') {
      return first.promise
    }

    if (message['postId'] === '2') {
      return second.promise
    }

    return remaining.promise
  })

  using _imports = vi.doMock('#imports', () => ({
    browser,
  }))
  const { useHlsChoices } =
    await import('../../features/media-selection/composables/useHlsChoices')
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  const choices = scope.run(() => useHlsChoices(() => posts.value))

  expect.assert(choices)
  expect(calls.map(call => call['postId'])).toEqual(['1', '2', '3', '4'])

  posts.value = posts.value.slice(1)
  await nextTick()
  const renditions = [{ width: 1280, height: 720, bitrate: 1000000 }]

  first.resolve(renditions)
  await setImmediate()
  expect(choices.value.size).toBe(0)
  expect(calls.at(-1)?.['postId']).toBe('5')

  second.resolve(renditions)
  await setImmediate()
  expect(choices.value.get('2:1:video')).toEqual(renditions)
  expect(calls).toHaveLength(6)

  scope.stop()
  remaining.resolve(renditions)
  await setImmediate()
  expect(choices.value.size).toBe(1)
  expect(calls).toHaveLength(6)
})
