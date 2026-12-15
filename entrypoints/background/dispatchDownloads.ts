import { isArray } from '@ntnyq/utils'
import { readDownloadPreferences } from '~/features/preferences/downloadPreferences'
import type {
  DownloadRequest,
  VideoDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { createDownloadManager } from './downloadManager'

/**
 * Dispatch validated requests once per format and preserve the caller's
 * response shape.
 */
export async function dispatchDownloads(
  input: DownloadRequest | DownloadRequest[],
  force: boolean,
  manager: ReturnType<typeof createDownloadManager>,
  openFileJob: (
    requests: DownloadRequest[],
    preferences: DownloadPreferences,
  ) => Promise<void>,
) {
  const requests = isArray(input) ? input : [input]

  // A single ordinary MP4 needs no additional preference read before admission.
  if (
    !isArray(input)
    && input.type === 'download-video'
    && input.kind !== 'animated_gif'
  ) {
    return manager.enqueueDownload(input, force)
  }

  const preferences = await readDownloadPreferences()
  const images: DownloadRequest[] = []
  const gifs: DownloadRequest[] = []
  const videos: VideoDownloadRequest[] = []
  const routes = requests.map(request => {
    if (request.type === 'download-image') {
      images.push(request)

      return 'image'
    }

    if (
      request.kind === 'animated_gif'
      && preferences.gifDownloadFormat === 'gif'
    ) {
      gifs.push(request)

      return 'gif'
    }

    videos.push(request)

    return 'mp4'
  })

  if (!isArray(input)) {
    if (videos[0]) {
      return manager.enqueueDownload(videos[0], force)
    }

    await openFileJob(requests, preferences)

    return {
      ok: true,
      conversion: routes[0],
    }
  }

  if (videos.length === requests.length) {
    return {
      ok: true,
      results: await manager.enqueueBatch(videos, force),
    }
  }

  // File jobs and native admission fail independently.
  const [image, gif, mp4] = await Promise.allSettled([
    images.length ? openFileJob(images, preferences) : undefined,
    gifs.length ? openFileJob(gifs, preferences) : undefined,
    videos.length ? manager.enqueueBatch(videos, force) : [],
  ])
  const failure = { ok: false, error: 'actionFailed' }
  let index = 0
  const results = requests.map(({ postId, mediaIndex }, i) => {
    const conversion = routes[i]

    if (conversion === 'mp4') {
      const item = mp4.status === 'fulfilled' ? mp4.value[index++] : undefined

      return item ?? { postId, mediaIndex, result: failure }
    }

    const job = conversion === 'image' ? image : gif

    return {
      postId,
      mediaIndex,
      result: job.status === 'fulfilled' ? { ok: true, conversion } : failure,
    }
  })

  return {
    ok: true,
    results,
  }
}
