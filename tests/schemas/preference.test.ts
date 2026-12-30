import * as v from 'valibot'
import { expect, expectTypeOf, test } from 'vitest'
import { POST_BAR_DISPLAYS } from '~/constants/display'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { DownloadPreferencesSchema } from '~/schemas/preference/download'
import { FloatingPositionSchema } from '~/schemas/preference/floatingPosition'
import { normalizePostBarPreferences } from '~/schemas/preference/postBar'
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

test('post bar defaults are independent of downloads', () => {
  expect(normalizePostBarPreferences(undefined)).toStrictEqual({
    order: [
      'download',
      'reader',
      'shareCard',
      'copyLink',
      ASSISTANT_MODES.translate,
      ASSISTANT_MODES.summary,
      'readStatus',
    ],
    download: true,
    reader: true,
    shareCard: true,
    copyLink: true,
    [ASSISTANT_MODES.translate]: true,
    [ASSISTANT_MODES.summary]: true,
    readStatus: false,
    linkFormat: 'clean',
    toolboxOnly: false,
    compact: true,
    separator: true,
    display: POST_BAR_DISPLAYS.auto,
  })
  expect(
    v.parse(DownloadPreferencesSchema, { postBar: {} }),
  ).not.toHaveProperty('postBar')
})

test('post actions preserve hidden rows and recover invalid orders independently', () => {
  const layout = {
    order: ['reader', 'shareCard', 'download'],
    shareCard: false,
    reader: false,
    download: true,
    toolboxOnly: true,
    compact: false,
    separator: false,
    display: POST_BAR_DISPLAYS.icons,
  }

  expect(normalizePostBarPreferences(layout)).toMatchObject({
    ...layout,
    order: [
      ...layout.order,
      'copyLink',
      ASSISTANT_MODES.translate,
      ASSISTANT_MODES.summary,
      'readStatus',
    ],
  })

  for (const order of [
    ['reader', 'reader'],
    ['shareCard', 'download'],
    [],
    null,
  ]) {
    expect(normalizePostBarPreferences({ ...layout, order })).toMatchObject({
      ...layout,
      order: [
        'download',
        'reader',
        'shareCard',
        'copyLink',
        ASSISTANT_MODES.translate,
        ASSISTANT_MODES.summary,
        'readStatus',
      ],
    })
  }
})

test('older bar layouts retain explicit sizing while new fields recover independently', () => {
  const postBar = normalizePostBarPreferences({
    display: 'unknown',
    separator: 'no',
    compact: false,
    reader: false,
  })

  expect(postBar).toMatchObject({
    display: POST_BAR_DISPLAYS.auto,
    separator: true,
    compact: false,
    reader: false,
  })
  expect(
    normalizePostBarPreferences({ display: POST_BAR_DISPLAYS.labels }).display,
  ).toBe(POST_BAR_DISPLAYS.labels)
})

test('adding share cards preserves the previous two actions and their visibility', () => {
  const postBar = normalizePostBarPreferences({
    order: ['reader', 'download'],
    download: false,
    display: POST_BAR_DISPLAYS.icons,
  })

  expect(postBar).toMatchObject({
    order: [
      'reader',
      'download',
      'shareCard',
      'copyLink',
      ASSISTANT_MODES.translate,
      ASSISTANT_MODES.summary,
      'readStatus',
    ],
    shareCard: true,
    download: false,
    display: POST_BAR_DISPLAYS.icons,
  })
})

test('keeps menu-only actions and restores invalid placements and formats independently', () => {
  const postBar = {
    copyLink: 'menu',
    reader: 'menu',
    readStatus: true,
    [ASSISTANT_MODES.summary]: false,
    [ASSISTANT_MODES.translate]: 'bad',
    linkFormat: 'fx',
  }

  expect(normalizePostBarPreferences(postBar)).toMatchObject({
    ...postBar,
    [ASSISTANT_MODES.translate]: true,
  })
  expect(
    normalizePostBarPreferences({ ...postBar, linkFormat: 'bad' }).linkFormat,
  ).toBe('clean')
})
