import {
  createDeferred,
  noop,
  raceWithSignal,
  STORAGE_UNITS,
} from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import {
  fetchReplayPlaylist,
  fetchReplayResource,
} from '~/entrypoints/replay/fetchReplay'
import { ReplayFetchError } from '~/entrypoints/replay/replayErrors'
import { ReplayFormatError, ReplayLimitError } from '~/utils/replay/errors'

const playlist = 'https://video.twimg.com/master.m3u8'
const segment = 'https://video.twimg.com/segment.ts'

test('uses at most three attempts for transient network and HTTP failures', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new TypeError('Disconnected'))
    .mockResolvedValue(new Response(null, { status: 503 }))

  await expect(
    fetchReplayPlaylist(playlist, new AbortController().signal),
  ).rejects.toBeInstanceOf(ReplayFetchError)
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('stops on access errors and oversized playlists', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(
      new Response('playlist', {
        headers: { 'content-length': String(STORAGE_UNITS.MB + 1) },
      }),
    )
  const { signal } = new AbortController()

  await expect(fetchReplayPlaylist(playlist, signal)).rejects.toBeInstanceOf(
    ReplayFetchError,
  )
  expect(fetch).toHaveBeenCalledTimes(1)
  await expect(fetchReplayPlaylist(playlist, signal)).rejects.toBeInstanceOf(
    ReplayLimitError,
  )
  expect(fetch).toHaveBeenCalledTimes(2)
})

test.each([true, false])(
  'respects the malformed segment retry setting (%s)',
  async retryMalformed => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('invalid'))
    const validate = () => {
      throw new ReplayFormatError()
    }

    await expect(
      fetchReplayResource(segment, {
        signal: new AbortController().signal,
        validate,
        retryMalformed,
      }),
    ).rejects.toBeInstanceOf(ReplayFormatError)
    expect(fetch).toHaveBeenCalledTimes(retryMalformed ? 2 : 1)
  },
)

test('cancelling a segment aborts the active request and prevents further attempts', async () => {
  const controller = new AbortController()
  const started = createDeferred<AbortSignal>()
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((_url, init) => {
      const signal = init?.signal

      expect.assert(signal)
      started.resolve(signal)

      return raceWithSignal(createDeferred<Response>().promise, signal)
    })
  const request = fetchReplayResource(segment, {
    signal: controller.signal,
    validate: noop,
  })
  const signal = await started.promise

  controller.abort()
  await expect(request).rejects.toBe(controller.signal.reason)
  expect(signal.aborted).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)
})
