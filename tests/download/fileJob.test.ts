import { hash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  createLegacyHistory,
  getFileKey,
} from '../../entrypoints/background/fileHistory'
import { readFileJob } from '../../features/file-jobs/utils/fileJob'
import type { ImageDownloadRequest } from '../../features/downloads/types'

const { sendMessage, search, get, set } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  search: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: { id: 'extension', sendMessage },
    storage: { local: { get, set } },
    downloads: { search },
  },
}))

const request: ImageDownloadRequest = {
  type: 'download-image',
  kind: MEDIA_KINDS.photo,
  url: 'https://pbs.twimg.com/media/sample?format=jpg&name=orig',
  postId: '123',
  mediaIndex: 1,
}
const gif = {
  type: 'download-video',
  kind: MEDIA_KINDS.animatedGif,
  url: 'https://video.twimg.com/sample.mp4',
  postId: '123',
  mediaIndex: 1,
  mediaId: '345',
} as const

test('file keys hash the image URL or GIF media ID and fall back to the post position', async () => {
  expect(await getFileKey(request)).toBe(hash('sha256', request.url))
  expect(await getFileKey(gif)).toBe(hash('sha256', 'gif:345'))
  expect(await getFileKey({ ...gif, mediaId: undefined })).toBe(
    hash('sha256', '123/1'),
  )
})

test('only restores valid GIF requests tied to queue IDs', async () => {
  const job = {
    requests: [gif],
    queueIds: [-1],
    filenameTemplate: '{postId}',
    saveAs: true,
  }

  sendMessage.mockResolvedValue({ ok: true, job })
  expect(await readFileJob(crypto.randomUUID())).toEqual(job)

  for (const fields of [
    { requests: [request] },
    { filenameTemplate: '../file' },
    { queueIds: [] },
  ]) {
    sendMessage.mockResolvedValue({ ok: true, job: { ...job, ...fields } })
    expect(await readFileJob(crypto.randomUUID())).toBeUndefined()
  }
})

test('legacy duplicate checks verify ownership, native URL and file existence for images and GIFs', async () => {
  const { hasLegacyDownload } = createLegacyHistory()
  const record = { id: 5, url: 'blob:local' }
  const native = {
    ...record,
    state: 'complete',
    exists: true,
    byExtensionId: 'extension',
  }

  get.mockResolvedValue({
    imageDownloadHistory: [
      { ...record, key: request.url, id: -1 },
      { ...record, key: request.url },
    ],
    gifDownloadHistory: [{ ...record, key: '123/1' }],
  })
  search.mockResolvedValue([native])
  expect(await hasLegacyDownload(request, await getFileKey(request))).toBe(true)
  expect(await hasLegacyDownload(gif, await getFileKey(gif))).toBe(true)

  for (const patch of [
    { exists: false },
    { state: 'interrupted' },
    { url: 'blob:other' },
    { byExtensionId: 'other' },
  ]) {
    search.mockResolvedValue([{ ...native, ...patch }])
    expect(await hasLegacyDownload(request, await getFileKey(request))).toBe(
      false,
    )
  }
})

test('removing selected records also retires their legacy reminders, preserving unrelated files', async () => {
  const other = {
    key: 'https://pbs.twimg.com/media/other.jpg',
    id: 6,
    url: 'blob:other',
  }
  const saved = { id: 5, url: 'blob:local' }

  get.mockResolvedValue({
    imageDownloadHistory: [{ ...saved, key: request.url }, other],
    gifDownloadHistory: [{ ...saved, key: 'gif:345' }],
  })
  const { clearLegacyDownloads } = createLegacyHistory()

  await clearLegacyDownloads([
    {
      id: -1,
      filename: 'sample.png',
      fileKey: await getFileKey(request),
      request: {
        type: 'file-task',
        kind: MEDIA_KINDS.photo,
        postId: '123',
        mediaIndex: 1,
      },
    },
    {
      id: -2,
      filename: 'sample.gif',
      fileKey: await getFileKey(gif),
      request: {
        type: 'file-task',
        kind: MEDIA_KINDS.animatedGif,
        postId: '123',
        mediaIndex: 1,
        mediaId: '345',
      },
    },
  ])
  expect(set).toHaveBeenCalledWith({ imageDownloadHistory: [other] })
  expect(set).toHaveBeenCalledWith({ gifDownloadHistory: [] })
  await clearLegacyDownloads([], true)
  expect(set).toHaveBeenCalledWith({ imageDownloadHistory: [] })
})
