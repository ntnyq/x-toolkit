import { expect, test, vi } from 'vitest'
import { fetchBestAvailableImage } from '../../features/file-jobs/utils/image'
import { readBoundedBlob } from '../../features/file-jobs/utils/readBlob'
import { buildFilename } from '../../features/preferences/utils/filename'

const url = 'https://pbs.twimg.com/media/photo.jpg'
const signal = new AbortController().signal

test('downloads the original bytes without credentials, tracking parameters or redirects', async () => {
  const bytes = Uint8Array.of(255, 216, 255, 217)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }),
    )

  vi.stubGlobal('fetch', fetch)
  const result = await fetchBestAvailableImage(`${url}?other=1`, signal)

  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://pbs.twimg.com/media/photo?format=jpg&name=orig',
    expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }),
  )
  expect(result).toMatchObject({ size: 'orig', extension: 'jpg' })
  expect(await result.file.bytes()).toEqual(bytes)
})

test('tries smaller renditions in order and uses the returned format and size in filenames', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementationOnce(async () => new Response(null, { status: 400 }))
    .mockImplementationOnce(async () => new Response(null, { status: 404 }))
    .mockResolvedValue(
      new Response('data', { headers: { 'content-type': 'image/png' } }),
    )

  vi.stubGlobal('fetch', fetch)
  const result = await fetchBestAvailableImage(url, signal)

  expect(
    fetch.mock.calls.map(([input]) =>
      new URL(String(input)).searchParams.get('name'),
    ),
  ).toEqual(['orig', '4096x4096', 'large'])
  expect(
    buildFilename(
      {
        type: 'download-image',
        url,
        mediaIndex: 2,
        postId: '123',
        author: 'artist',
      },
      '{sourceAuthor}_{sourcePostId}_{index}_{quality}.mp4',
      { extension: result.extension, imageSize: result.size },
    ),
  ).toBe('artist_123_2_large.png')
})

test('rejects access failures and invalid or oversized bodies without requesting smaller sizes', async () => {
  for (const response of [
    new Response(null, { status: 403 }),
    new Response('partial', {
      status: 206,
      headers: { 'content-type': 'image/png', 'content-range': 'bytes 0-6/20' },
    }),
    new Response('<html>'),
    new Response(null, { headers: { 'content-type': 'image/png' } }),
    new Response('x', {
      headers: { 'content-type': 'image/png', 'content-length': '999999999' },
    }),
  ]) {
    const fetch = vi.fn().mockResolvedValue(response)

    vi.stubGlobal('fetch', fetch)
    await expect(fetchBestAvailableImage(url, signal)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledOnce()
  }

  await expect(
    readBoundedBlob(new Response('abcd'), 'image/png', 3),
  ).rejects.toThrow('size limit')
})

test('does not fetch untrusted URLs or cancelled images and stops when cancelled between sizes', async () => {
  const controller = new AbortController()
  const fetch = vi.fn().mockImplementation(async () => {
    controller.abort()

    return new Response(null, { status: 404 })
  })

  vi.stubGlobal('fetch', fetch)
  await expect(
    fetchBestAvailableImage('https://example.org/media/a.jpg', signal),
  ).rejects.toThrow()
  await expect(
    fetchBestAvailableImage(url, AbortSignal.abort()),
  ).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  await expect(
    fetchBestAvailableImage(url, controller.signal),
  ).rejects.toThrow()
  expect(fetch).toHaveBeenCalledOnce()
})

test('reports received image bytes with an unknown total for streaming responses', async () => {
  const progress = vi.fn()
  const data = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2))
      controller.enqueue(Uint8Array.of(3))
      controller.close()
    },
  })

  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(data, { headers: { 'content-type': 'image/png' } }),
      ),
  )
  await fetchBestAvailableImage(url, signal, progress)
  expect(progress.mock.calls).toEqual([
    [2, -1],
    [3, -1],
  ])
  await readBoundedBlob(
    new Response('data', { headers: { 'content-length': '4' } }),
    'image/png',
    10,
    progress,
  )
  expect(progress).toHaveBeenLastCalledWith(4, 4)
})
