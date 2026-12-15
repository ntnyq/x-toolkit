import { expect, test } from 'vitest'
import {
  normalizeDownloadButtonPosition,
  normalizePreferences,
} from '../../features/preferences/utils/preferences'

test('defaults to direct downloads for missing or invalid save-location preferences', () => {
  for (const input of [
    undefined,
    null,
    {},
    { saveAs: undefined },
    { saveAs: null },
    { saveAs: 'true' },
    { saveAs: 1 },
  ]) {
    expect(normalizePreferences(input).saveAs).toBe(false)
  }
})

test('preserves explicit save-location choices for existing users', () => {
  expect(normalizePreferences({ saveAs: true }).saveAs).toBe(true)
  expect(normalizePreferences({ saveAs: false }).saveAs).toBe(false)
})

test('GIF format defaults to MP4 and accepts GIF as an explicit choice', () => {
  for (const value of [undefined, null, true, 'GIF', 'png', 'mp4']) {
    expect(
      normalizePreferences({ gifDownloadFormat: value }).gifDownloadFormat,
    ).toBe('mp4')
  }

  expect(
    normalizePreferences({ gifDownloadFormat: 'gif' }).gifDownloadFormat,
  ).toBe('gif')
})

test('the new post UI is opt-in and only accepts an explicit boolean true', () => {
  for (const input of [
    undefined,
    null,
    {},
    { useNewUi: false },
    { useNewUi: 'true' },
    { useNewUi: 1 },
  ]) {
    expect(normalizePreferences(input).useNewUi).toBe(false)
  }

  expect(normalizePreferences({ useNewUi: true }).useNewUi).toBe(true)
})

test('download icon placement retains the action row by default and accepts only supported positions', () => {
  for (const value of [
    undefined,
    null,
    '',
    true,
    1,
    {},
    'header',
    'invalid',
    'actionRow',
  ]) {
    expect(normalizeDownloadButtonPosition(value)).toBe('actionRow')
    expect(
      normalizePreferences({ downloadButtonPosition: value })
        .downloadButtonPosition,
    ).toBe('actionRow')
  }

  expect(normalizePreferences({}).downloadButtonPosition).toBe('actionRow')
  expect(
    normalizePreferences({ downloadButtonPosition: 'postHeader' })
      .downloadButtonPosition,
  ).toBe('postHeader')
})

test('concurrency defaults to three and only accepts integers from one to six', () => {
  for (const concurrency of [
    undefined,
    0,
    7,
    -1,
    '3',
    1.5,
    Number.NaN,
    Infinity,
  ]) {
    expect(normalizePreferences({ concurrency }).concurrency).toBe(3)
  }

  for (const concurrency of [1, 2, 3, 4, 5, 6]) {
    expect(normalizePreferences({ concurrency }).concurrency).toBe(concurrency)
  }
})
test('invalid quality falls back to the highest rendition', () => {
  expect(normalizePreferences({ quality: 'invalid' }).quality).toBe('highest')
})
