import { pick, uniqueWith } from '@ntnyq/utils'
import { fetchReplayPlaylist } from '~/entrypoints/replay/fetchReplay'
import {
  isSameRendition,
  listReplayVariants,
  parseReplayTrack,
} from '~/utils/replay/playlist'

/**
 * Fetch only the captured playlist, without cookies, redirects or media segments.
 *
 * @param playlist - Captured HLS playlist URL to inspect for renditions.
 */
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

    return uniqueWith(
      variants.map(variant => pick(variant, ['width', 'height', 'bitrate'])),
      isSameRendition,
    )
  } finally {
    clearTimeout(timer)
  }
}
