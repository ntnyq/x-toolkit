import { expect, test, vi } from 'vitest'
import { downloadReplay } from '~/entrypoints/replay/downloadReplay'
import { DOWNLOAD_PHASES } from '~/features/downloads/constants'
import { normalizePreferences } from '~/features/preferences/utils/preferences'
import type { HlsSource } from '~/schemas/replay/video'

const { stage, assemble, save } = vi.hoisted(() => ({
  stage: vi.fn(),
  assemble: vi.fn(),
  save: vi.fn(),
}))

vi.mock('~/entrypoints/replay/stageReplay', () => ({
  stageReplay: stage,
}))
vi.mock('~/entrypoints/replay/assembleReplay', () => ({
  assembleReplay: assemble,
}))
vi.mock('~/utils/download/saveBlob', () => ({
  saveBlob: save,
}))

const video = {
  postId: '123',
  mediaIndex: 3,
  mediaId: '13_456',
  author: 'author',
  sourceAuthor: 'creator',
  sourcePostId: '987',
  playlist: 'https://video.twimg.com/master.m3u8',
}
const broadcast = {
  post: {
    id: 'broadcast-replay1',
    broadcastId: 'replay1',
    author: 'host',
    text: '',
    media: [],
  },
  playlist: 'https://prod-fastly-p.video.pscp.tv/master.m3u8',
}
const preferences = normalizePreferences({
  filenameTemplate:
    '{author}_{postId}_{index}_{sourceAuthor}_{sourcePostId}_{quality}',
  saveAs: true,
})

test('videos and broadcasts use one workspace and retain distinct filename identities', async () => {
  const removeEntry = vi.fn().mockResolvedValue(undefined)
  const dispose = vi.fn().mockResolvedValue(undefined)
  const file = new Blob(['mp4'])
  const request = vi.fn(
    (_name: string, _options: LockOptions, run: () => Promise<void>) => run(),
  )

  vi.stubGlobal('navigator', {
    locks: { request },
    storage: {
      async estimate() {
        return {
          quota: 4096,
          usage: 0,
        }
      },
      async getDirectory() {
        return {
          removeEntry,
          getDirectoryHandle: async () => ({}),
        }
      },
    },
  })
  stage.mockResolvedValue({
    video: file,
    stagedBytes: 100,
    variant: { width: 720, height: 1280 },
  })
  assemble.mockResolvedValue({ file, dispose })

  async function run(source: HlsSource, filename: string, directory?: string) {
    const { signal } = new AbortController()
    const phases: string[] = []

    const result = await downloadReplay(source, {
      filenameTemplate: preferences.filenameTemplate,
      saveAs: preferences.saveAs,
      directory,
      quality: '720p',
      signal,
      onProgress: state => phases.push(state.phase),
    })

    expect(request).toHaveBeenLastCalledWith(
      'broadcast-replay',
      { signal },
      expect.any(Function),
    )
    expect(stage).toHaveBeenLastCalledWith(
      source.playlist,
      {},
      expect.objectContaining({ quality: '720p', signal }),
    )
    expect(assemble).toHaveBeenLastCalledWith(
      file,
      expect.objectContaining({ directory: {}, signal }),
    )
    expect(save).toHaveBeenLastCalledWith(file, {
      filename: (directory ?? '') + filename,
      saveAs: true,
      signal,
    })
    expect(result.filename).toBe(filename)
    expect(phases).toEqual([
      DOWNLOAD_PHASES.waiting,
      DOWNLOAD_PHASES.validating,
      DOWNLOAD_PHASES.assembling,
      DOWNLOAD_PHASES.saving,
    ])
  }

  await run(video, 'author_123_3_creator_987_720x1280.mp4', 'archive/')
  await run(broadcast, 'host_replay1_1_host_replay1_720x1280.mp4')
  expect(dispose).toHaveBeenCalledTimes(2)
  expect(removeEntry).toHaveBeenCalledTimes(4)
})

test('cancelling while waiting for the HLS lock leaves the active workspace untouched', async () => {
  const controller = new AbortController()
  const getDirectory = vi.fn()

  vi.stubGlobal('navigator', {
    locks: {
      request(_name: string, { signal }: { signal: AbortSignal }) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        })
      },
    },
    storage: { getDirectory },
  })
  const progress = vi.fn()
  const pending = downloadReplay(video, {
    filenameTemplate: preferences.filenameTemplate,
    saveAs: preferences.saveAs,
    quality: 'highest',
    signal: controller.signal,
    onProgress: progress,
  })

  expect(progress).toHaveBeenCalledWith({ phase: DOWNLOAD_PHASES.waiting })
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(getDirectory).not.toHaveBeenCalled()
})
