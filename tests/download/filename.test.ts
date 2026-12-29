import { expect, test } from 'vitest'
import { DEFAULT_FILENAME_TEMPLATE } from '../../features/preferences/constants/filename'
import {
  buildFilename,
  validateFilenameTemplate,
} from '../../features/preferences/utils/filename'

test('generates the GIF extension and inserts the converted dimensions in the filename', () => {
  const request = { postId: '123', mediaIndex: 1 }

  expect(
    buildFilename(request, '{postId}_{quality}.mp4', {
      dimensions: { width: 480, height: 270 },
      extension: 'gif',
    }),
  ).toBe('123_480x270.gif')
  expect(buildFilename(request, '{postId}.gif', { extension: 'gif' })).toBe(
    '123.gif',
  )
  expect(buildFilename(request, '{postId}.mp4')).toBe('123.mp4')
})

test('validates templates and preserves safe fallbacks for missing metadata', () => {
  for (const template of [
    '',
    '../{postId}',
    'folder/{postId}',
    '{unknown}',
    '{postId',
    'bad\nname',
    'x'.repeat(161),
  ]) {
    expect(
      validateFilenameTemplate(template),
      `Template: ${template}`,
    ).not.toBe('')
  }

  const request = {
    type: 'download-video' as const,
    postId: '123',
    mediaIndex: 1,
    url: 'https://video.twimg.com/1280x720/video.mp4',
  }

  expect(buildFilename(request, DEFAULT_FILENAME_TEMPLATE)).toBe(
    'unknown_undated_123_1_1280x720.mp4',
  )
  expect(buildFilename(request, 'CON')).toBe('_CON.mp4')
  expect(buildFilename(request, '{postId}.mp4')).toBe('123.mp4')
  expect(
    new TextEncoder().encode(buildFilename(request, '中'.repeat(150))).length,
  ).toBeLessThanOrEqual(204)
})
