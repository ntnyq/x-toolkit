import { fetchReplayPlaylist } from '~/entrypoints/replay/fetchReplay'
import { listReplayVariants, parseReplayTrack } from '~/utils/replay/playlist'

/** Fetch only the captured playlist, without cookies, redirects or media segments. */
export async function inspectHlsChoices(playlist: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)

  try {
    const body = await fetchReplayPlaylist(playlist, controller.signal)
    const variants = listReplayVariants(body, playlist)

    if (!variants) {
      parseReplayTrack(body, playlist)

      return []
    }

    const choices = variants.map(({ width, height, bitrate }) => ({
      width,
      height,
      bitrate,
    }))

    return choices.filter(
      (item, index) =>
        choices.findIndex(
          other =>
            other.width === item.width
            && other.height === item.height
            && other.bitrate === item.bitrate,
        ) === index,
    )
  } finally {
    clearTimeout(timer)
  }
}
