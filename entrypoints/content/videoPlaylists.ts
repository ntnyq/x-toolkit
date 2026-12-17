import { MAX_CACHED_POSTS } from '~/constants/video'
import { normalizeImageUrl } from '~/utils/video/images'
import { normalizeVideoUrl } from '~/utils/video/url'
import type { ContentScriptContext } from '#imports'

/**
 * Matches only master playlists, excluding nested audio and video renditions.
 * X uses the same video family and decimal ID in the player poster.
 */
const RE_MASTER_PLAYLIST =
  /^https:\/\/video\.twimg\.com\/(amplify_video|ext_tw_video)\/(\d{1,25})\/(?:pu\/)?pl\/[\w-]+\.m3u8(?:\?|$)/

/**
 * Recovers sources for blob players when X has already removed its inline data.
 * Buffered resource entries include playback that started before observation.
 *
 * @param ctx - Content script lifetime owning the resource observer.
 * @param onChange - Schedules a scan when another playlist becomes available.
 * @returns A lookup restricted to matching X video posters.
 */
export function observeVideoPlaylists(
  ctx: ContentScriptContext,
  onChange: () => void,
) {
  const playlists = new Map<string, string>()

  if (window.PerformanceObserver !== undefined) {
    const observer = new window.PerformanceObserver(list => {
      if (
        ctx.isInvalid
        || /^\/(?:messages|i\/chat)(?:\/|$)/i.test(location.pathname)
      ) {
        return
      }

      for (const { name } of list.getEntries()) {
        const match = RE_MASTER_PLAYLIST.exec(name)

        if (!match) {
          continue
        }

        const key = `${match[1]}/${match[2]}`
        const url = normalizeVideoUrl(name, 'm3u8')

        if (!url || playlists.get(key) === url) {
          continue
        }

        playlists.delete(key)
        playlists.set(key, url)
        const oldest = playlists.keys().next().value

        if (oldest && playlists.size > MAX_CACHED_POSTS) {
          playlists.delete(oldest)
        }

        onChange()
      }
    })

    observer.observe({ type: 'resource', buffered: true })
    ctx.onInvalidated(() => observer.disconnect())
  }

  return (poster: string) => {
    const image = normalizeImageUrl(poster)
    const match =
      image
      && /^https:\/\/pbs\.twimg\.com\/(amplify_video|ext_tw_video)_thumb\/(\d+)\//.exec(
        image,
      )

    if (match && match[2]) {
      const hlsUrl = playlists.get(`${match[1]}/${match[2]}`)

      if (hlsUrl) {
        return {
          id: match[2],
          hlsUrl,
        }
      }
    }
  }
}
