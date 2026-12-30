import { createVideoTitleExtractor } from 'video-title-extractor'
import { MEDIA_KINDS } from '~/constants/media'
import { buildFilename } from '~/features/preferences/utils/filename'
import type { VideoTitleResult } from 'video-title-extractor'
import type { VideoDownloadRequest } from '~/features/downloads'
import type { VideoTitlePreferences } from '~/schemas/preference/videoTitle'

/**
 * Share one model policy and one decision per post within this submission.
 * @param preferences - Validated local recognition settings.
 * @returns A resolver for direct MP4 requests and the settings preview.
 */
export function createVideoTitleResolver(preferences: VideoTitlePreferences) {
  const cache = new Map<string, VideoTitleResult>()
  const extract = createVideoTitleExtractor({
    ...preferences,
    includeSeries: preferences.includeSeries.length
      ? preferences.includeSeries
      : undefined,
  })

  return (request: VideoDownloadRequest) => {
    const context = request.videoTitleContext

    if (
      !preferences.enabled
      || !context
      || request.kind === MEDIA_KINDS.animatedGif
    ) {
      return
    }

    let result = cache.get(request.postId)

    if (!result) {
      result = extract(context)
      cache.set(request.postId, result)
    }

    if (result.fallback) {
      return {
        result,
      }
    }

    const { series, season, part, episodeTitle } = result
    const formatEpisode = (value: number | null) =>
      value === null
        ? ''
        : String(value).padStart(preferences.episodePadding, '0')
    const episode = formatEpisode(result.episode)
    const episodeEnd = formatEpisode(result.episodeEnd)
    const episodeRange = episodeEnd ? `${episode}-${episodeEnd}` : episode
    const titleTokens = {
      series,
      season: String(season ?? ''),
      episode,
      episodeEnd,
      episodeRange,
      part: part ?? '',
      episodeTitle: episodeTitle ?? '',
      seasonLabel: season === null ? '' : `-第${season}季`,
      episodeLabel: episodeRange ? `-第${episodeRange}集` : '',
      partLabel: part ? `-${part}` : '',
      episodeTitleLabel: episodeTitle ? `-${episodeTitle}` : '',
    }
    const template = preferences.filenameTemplate
    const shouldAppendIndex =
      context.mediaCount > 1 && !template.includes('{index}')

    return {
      result,
      filename: buildFilename(request, template, {
        titleTokens,
        appendIndex: shouldAppendIndex,
      }),
    }
  }
}
