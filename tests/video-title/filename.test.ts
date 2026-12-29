import { expect, test } from 'vitest'
import { normalizeVideoDownloadRequest } from '~/features/downloads/utils/requests'
import { FILENAME_PREVIEW_REQUEST } from '~/features/preferences/constants/filename'
import {
  buildFilename,
  validateFilenameTemplate,
} from '~/features/preferences/utils/filename'
import { createVideoTitleResolver } from '~/features/video-title/utils/filename'
import {
  normalizeVideoTitlePreferences,
  validateVideoTitleTemplate,
} from '~/schemas/preference/videoTitle'
import type { VideoTitlePreferences } from '~/schemas/preference/videoTitle'

function resolve(
  text: string,
  settings: Partial<VideoTitlePreferences> = {},
  mediaCount = 1,
) {
  return createVideoTitleResolver(
    normalizeVideoTitlePreferences({ enabled: true, ...settings }),
  )({ ...FILENAME_PREVIEW_REQUEST, videoTitleContext: { text, mediaCount } })
}

test('keeps regular templates independent and disables corrupt title preferences', () => {
  expect(normalizeVideoTitlePreferences().enabled).toBe(false)
  expect(validateFilenameTemplate('{series}')).toBe('filename.tokens')
  expect(validateVideoTitleTemplate('{author}')).toBe(
    'videoTitle.missingSeries',
  )
  expect(validateVideoTitleTemplate('{series}_{sourceAuthor}')).toBe('')

  for (const invalid of [
    { minConfidence: 1.2 },
    { minConfidenceGap: -1 },
    { episodePadding: 1 },
    { minEpisode: 5, maxEpisode: 4 },
    { maxSeriesLength: 0 },
    { filenameTemplate: '../{series}' },
    { filenameTemplate: '{series}{bad}' },
  ]) {
    expect(
      normalizeVideoTitlePreferences({ enabled: true, ...invalid }).enabled,
    ).toBe(false)
  }
})

test('renders optional labels, ranges, subtitles and ordinary metadata in one pass', () => {
  expect(resolve('🔥 AI短剧《末日求生》第十二集，精彩继续！')?.filename).toBe(
    '末日求生-第012集.mp4',
  )
  expect(resolve('《末日求生》第二季第3集（上）')?.filename).toBe(
    '末日求生-第2季-第003集-上.mp4',
  )
  expect(
    resolve('《末日求生》第1至12集', { episodePadding: 2 })?.filename,
  ).toBe('末日求生-第01-12集.mp4')
  expect(
    resolve('《末日求生》第3集：归来', {
      episodePadding: 0,
      filenameTemplate:
        '{author}_{series}_{episodeRange}{episodeTitleLabel}_{quality}.mp4',
    })?.filename,
  ).toBe('ntnyq_末日求生_3-归来_1920x1080.mp4')
  expect(resolve('《末日求生》全集', { requireEpisode: false })?.filename).toBe(
    '末日求生.mp4',
  )
  expect(
    buildFilename(FILENAME_PREVIEW_REQUEST, '{series}', {
      titleTokens: { series: '../{author}/剧名?' },
    }),
  ).toBe('__{author}_剧名_.mp4')
  const long = buildFilename(FILENAME_PREVIEW_REQUEST, '{series}', {
    titleTokens: { series: '剧'.repeat(100) },
    appendIndex: true,
  })

  expect(long.endsWith('_1.mp4')).toBe(true)
  expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(204)
})

test.each([59, 60])(
  'keeps both media indices for a %i-character series and a 19-digit post ID',
  length => {
    const series = '剧'.repeat(length)
    const resolveTitle = createVideoTitleResolver(
      normalizeVideoTitlePreferences({
        enabled: true,
        allowMultipleMedia: true,
        filenameTemplate: '{series}_{postId}_{index}',
      }),
    )
    const filenames = [1, 2].map(
      mediaIndex =>
        resolveTitle({
          ...FILENAME_PREVIEW_REQUEST,
          mediaIndex,
          videoTitleContext: { text: `《${series}》第3集`, mediaCount: 2 },
        })?.filename,
    )

    expect(filenames).toEqual(
      [1, 2].map(
        index =>
          `${series.slice(0, 59)}_${FILENAME_PREVIEW_REQUEST.postId}_${index}.mp4`,
      ),
    )
  },
)

test('keeps a two-digit index at the byte limit and avoids duplicating a leading index', () => {
  const request = { ...FILENAME_PREVIEW_REQUEST, mediaIndex: 12 }
  const titleTokens = { series: '剧'.repeat(59) }

  expect(
    buildFilename(request, '{series}_{postId}_{index}.mp4', { titleTokens }),
  ).toBe(`${titleTokens.series}_${request.postId}_12.mp4`)
  expect(
    buildFilename(request, '{index}-{series}', {
      titleTokens: { series: '剧'.repeat(70) },
    }),
  ).toBe(`12-${'剧'.repeat(65)}.mp4`)
})

test('uses native rejection reasons and excludes exact matches before naming', () => {
  const text = '《末日求生》第3集'

  expect(resolve(text, { enabled: false })).toBeUndefined()
  expect(resolve(text, { includeSeries: ['  '] })?.filename).toBe(
    '末日求生-第003集.mp4',
  )
  expect(resolve(text, { includeSeries: ['其他'] })?.result).toMatchObject({
    reason: 'series-not-included',
  })
  expect(
    resolve(text, {
      includeSeries: ['末日求生'],
      excludeSeries: [' 末日求生 '],
    })?.result,
  ).toMatchObject({ reason: 'series-excluded' })
  expect(resolve(text, { requireSeason: true })?.result).toMatchObject({
    reason: 'missing-season',
  })
  expect(resolve(text, { minConfidence: 1 })?.result).toMatchObject({
    reason: 'low-confidence',
  })
  expect(resolve(text, { minEpisode: 4 })?.result).toMatchObject({
    reason: 'episode-out-of-bounds',
  })
  expect(resolve('《末日求生》全集')?.result).toMatchObject({
    reason: 'missing-episode',
  })
  expect(resolve('今天去公园散步')?.result).toMatchObject({
    reason: 'no-candidate',
  })
  expect(resolve(text, {}, 2)?.result).toMatchObject({
    reason: 'multiple-media',
  })
  expect(
    resolve(
      text,
      { allowMultipleMedia: true, filenameTemplate: '{index}-{series}' },
      2,
    )?.filename,
  ).toBe('1-末日求生.mp4')
})

test('discards malformed metadata without weakening the MP4 boundary', () => {
  for (const context of [
    { text: 'x'.repeat(281), mediaCount: 1 },
    { text: 'x', mediaCount: 0 },
    { text: 'x', mediaCount: 1.2 },
    { text: [], mediaCount: 1 },
  ]) {
    expect(
      normalizeVideoDownloadRequest({
        ...FILENAME_PREVIEW_REQUEST,
        videoTitleContext: context,
      }),
    ).toEqual(FILENAME_PREVIEW_REQUEST)
  }

  expect(
    normalizeVideoDownloadRequest({
      ...FILENAME_PREVIEW_REQUEST,
      url: 'https://example.org/a.mp4',
      videoTitleContext: { text: '《末日求生》第3集', mediaCount: 1 },
    }),
  ).toBeUndefined()
})
