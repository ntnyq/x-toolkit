import { expect, test } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_STATES,
  HISTORY_MEDIA_TYPES,
} from '~/features/downloads/constants'
import {
  filterDownloadHistory,
  isDownloadStatus,
  isTerminalDownload,
  splitDownloadFilename,
} from '../../features/downloads/utils/history'
import {
  createMediaSelectionRows,
  matchRowDownloads,
} from '../../features/media-selection/utils/selection'
import type { DownloadStatus } from '../../features/downloads/types'

/**
 * In-progress history fixture used to exercise text and author filters.
 */
const download: DownloadStatus = {
  id: 42,
  postId: '123',
  mediaIndex: 1,
  filename: 'Launch_Demo.mp4',
  author: 'Alice',
  startedAt: 1000,
  bytesReceived: 25,
  totalBytes: 100,
  state: DOWNLOAD_STATES.inProgress,
}

test('accepts queued identities, unknown sizes, legacy dates and all supported states', () => {
  for (const state of [
    DOWNLOAD_STATES.queued,
    DOWNLOAD_STATES.inProgress,
    DOWNLOAD_STATES.paused,
    DOWNLOAD_STATES.complete,
    DOWNLOAD_STATES.interrupted,
    DOWNLOAD_STATES.cancelled,
    DOWNLOAD_STATES.missing,
  ]) {
    expect(isDownloadStatus({ ...download, state }), `State: ${state}`).toBe(
      true,
    )
  }

  expect(
    isDownloadStatus({
      ...download,
      id: -1,
      state: DOWNLOAD_STATES.queued,
      startedAt: 0,
      totalBytes: -1,
      author: undefined,
    }),
  ).toBe(true)
})

test('rejects malformed history data before it reaches rendering or filtering', () => {
  for (const invalid of [
    undefined,
    null,
    [],
    {},
    { ...download, id: 1.5 },
    { ...download, id: Number.MAX_SAFE_INTEGER + 1 },
    { ...download, postId: 'not-a-post' },
    { ...download, filename: null },
    { ...download, mediaIndex: 0 },
    { ...download, mediaIndex: 17 },
    { ...download, mediaIndex: 1.5 },
    { ...download, bytesReceived: Number.NaN },
    { ...download, totalBytes: Infinity },
    { ...download, startedAt: undefined },
    { ...download, startedAt: Number.NaN },
    { ...download, startedAt: Infinity },
    { ...download, author: 3 },
    { ...download, createdAt: 0 },
    { ...download, error: {} },
    { ...download, state: 'unknown' },
    { ...download, state: [DOWNLOAD_STATES.complete] },
  ]) {
    expect(isDownloadStatus(invalid), `Entry: ${JSON.stringify(invalid)}`).toBe(
      false,
    )
  }
})

test('history clearing keeps queued, transferring and paused tasks', () => {
  for (const state of [
    DOWNLOAD_STATES.queued,
    DOWNLOAD_STATES.inProgress,
    DOWNLOAD_STATES.paused,
  ] as const) {
    expect(isTerminalDownload({ ...download, state }), `State: ${state}`).toBe(
      false,
    )
  }

  for (const state of [
    DOWNLOAD_STATES.complete,
    DOWNLOAD_STATES.interrupted,
    DOWNLOAD_STATES.cancelled,
    DOWNLOAD_STATES.missing,
  ] as const) {
    expect(isTerminalDownload({ ...download, state }), `State: ${state}`).toBe(
      true,
    )
  }
})

test('searches filenames, authors and post IDs without mutating or reordering history', () => {
  const history: DownloadStatus[] = [
    download,
    {
      ...download,
      id: 43,
      postId: '456',
      author: 'Bob',
      filename: 'Other.mp4',
    },
    {
      ...download,
      id: 44,
      postId: '789',
      author: undefined,
      filename: 'Demo.mp4',
    },
  ]
  const original = structuredClone(history)

  expect(
    filterDownloadHistory(history, { query: '  DEMO  ' }).map(item => item.id),
  ).toStrictEqual([42, 44])
  expect(
    filterDownloadHistory(history, { query: 'alice' }).map(item => item.id),
  ).toStrictEqual([42])
  expect(
    filterDownloadHistory(history, { query: '456' }).map(item => item.id),
  ).toStrictEqual([43])
  expect(filterDownloadHistory(history, { query: '  ' })).toStrictEqual(history)
  expect(filterDownloadHistory(history, { query: 'absent' })).toStrictEqual([])
  expect(history).toStrictEqual(original)
})

test('combines text search with an exact case-insensitive author filter', () => {
  const history: DownloadStatus[] = [
    download,
    { ...download, id: 43, author: 'AliceOther' },
    { ...download, id: 44, author: undefined },
  ]

  expect(
    filterDownloadHistory(history, { query: 'demo', author: '@aLiCe' }),
  ).toStrictEqual([download])
  expect(
    filterDownloadHistory(history, { query: 'absent', author: 'Alice' }),
  ).toStrictEqual([])
  expect(filterDownloadHistory(history, { author: 'Ali' })).toStrictEqual([])
})

test('keeps dimensions and extensions visible without changing the original filename', () => {
  for (const [name, suffix] of [
    ['field_notes_2026-12-12_123_1', '_1920x1080.mp4'],
    ['山谷', '-640x480.gif'],
    ['custom.name', '.webp'],
    ['no extension', ''],
  ] as const) {
    expect(splitDownloadFilename(name + suffix)).toStrictEqual([name, suffix])
  }
})

test('matches progress by media ID before legacy position and excludes photos and other posts', () => {
  const media = { id: '999', hasHls: false, variants: [] }
  const rows = createMediaSelectionRows(
    [
      {
        id: '123',
        text: '',
        media: [media, { ...media, kind: MEDIA_KINDS.photo }],
      },
    ],
    'highest',
    { excludedKeys: [], variantUrlByKey: {} },
  )
  const matches = matchRowDownloads(rows, [
    download,
    { ...download, id: 43, mediaId: '999', mediaIndex: 2 },
    { ...download, id: 44, mediaId: '888' },
    { ...download, id: 45, postId: '456' },
    { ...download, id: 46, mediaIndex: 2 },
  ])

  expect(matches.get('123:1')?.map(item => item.id)).toEqual([42, 43])
  expect(matches.get('123:2')).toEqual([])
})

test('combines media group, author and text filters and validates the saved image rendition', () => {
  const rows: DownloadStatus[] = [
    download,
    { ...download, id: -1, format: 'hls' },
    {
      ...download,
      id: -2,
      format: 'image',
      imageKind: 'photo',
      imageSize: 'orig',
      filename: 'one.jpg',
    },
    {
      ...download,
      id: -3,
      format: 'image',
      imageKind: 'poster',
      imageSize: 'large',
      filename: 'cover.png',
    },
    { ...download, id: -4, format: 'gif', filename: 'movie.gif' },
  ]

  expect(
    filterDownloadHistory(rows, { type: HISTORY_MEDIA_TYPES.video }),
  ).toEqual(rows.slice(0, 2))
  expect(
    filterDownloadHistory(rows, { type: HISTORY_MEDIA_TYPES.image }),
  ).toEqual(rows.slice(2, 4))
  expect(
    filterDownloadHistory(rows, {
      query: 'cover',
      author: '@alice',
      type: HISTORY_MEDIA_TYPES.image,
    }),
  ).toEqual([rows[3]])
  expect(
    filterDownloadHistory(rows, {
      query: 'cover',
      author: 'Bob',
      type: HISTORY_MEDIA_TYPES.image,
    }),
  ).toEqual([])
  expect(
    filterDownloadHistory(rows, { type: HISTORY_MEDIA_TYPES.gif }),
  ).toEqual([rows[4]])
  expect(rows.every(isDownloadStatus)).toBe(true)
  expect(isDownloadStatus({ ...rows[3], imageSize: 'invalid' })).toBe(false)
})
