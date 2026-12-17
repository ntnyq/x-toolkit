import * as v from 'valibot'
import { expect, expectTypeOf, test } from 'vitest'
import { DownloadPreferencesSchema } from '~/schemas/preference/download'
import { FloatingPositionSchema } from '~/schemas/preference/floatingPosition'
import { ThemeSchema } from '~/schemas/preference/theme'
import type { DownloadPreferences } from '~/features/preferences/types'

test('legacy preferences recover field by field without losing valid choices', () => {
  expectTypeOf<DownloadPreferences['quality']>().toEqualTypeOf<
    'highest' | '1080p' | '720p' | 'smallest'
  >()
  expectTypeOf<DownloadPreferences['downloadButtonPosition']>().toEqualTypeOf<
    'actionRow' | 'postHeader'
  >()

  const defaults = {
    concurrency: 3,
    downloadButtonPosition: 'actionRow',
    filenameTemplate: '{author}_{date}_{postId}_{index}_{quality}',
    gifDownloadFormat: 'mp4',
    mixedMediaPriority: 'video',
    quality: 'highest',
    saveAs: false,
    useNewUi: false,
  } satisfies DownloadPreferences

  for (const input of [undefined, null, [], {}]) {
    expect(v.parse(DownloadPreferencesSchema, input)).toStrictEqual(defaults)
  }

  expect(
    v.parse(DownloadPreferencesSchema, {
      saveAs: true,
      quality: '720p',
      concurrency: 7,
      filenameTemplate: '../file',
    }),
  ).toStrictEqual({ ...defaults, saveAs: true, quality: '720p' })

  expect(
    v.parse(DownloadPreferencesSchema, {
      useNewUi: 'true',
      gifDownloadFormat: 'gif',
      mixedMediaPriority: 'invalid',
      quality: 'unknown',
      concurrency: 2.5,
    }),
  ).toStrictEqual({ ...defaults, gifDownloadFormat: 'gif' })

  const settings = {
    ...defaults,
    filenameTemplate: '{postId}',
    downloadButtonPosition: 'postHeader',
    mixedMediaPriority: 'all',
    concurrency: 6,
  }

  expect(v.parse(DownloadPreferencesSchema, settings)).toStrictEqual(settings)
})

test('theme colors normalize to opaque RGB and invalid values use the default', () => {
  expect(v.parse(ThemeSchema, 'blue')).toBe('blue')
  expect(v.parse(ThemeSchema, '1 2 3')).toBe('rgb(1, 2, 3)')
  expect(v.parse(ThemeSchema, 'rgb(256, 0, 0)')).toBe('grok')
})

test('stored positions require a docking edge and finite coordinates', () => {
  const position = { x: -1.2, y: 20, edge: 'left' }

  expect(v.is(FloatingPositionSchema, position)).toBe(true)
  expect(v.is(FloatingPositionSchema, { ...position, x: Infinity })).toBe(false)
  expect(v.is(FloatingPositionSchema, { ...position, edge: 'center' })).toBe(
    false,
  )
})
