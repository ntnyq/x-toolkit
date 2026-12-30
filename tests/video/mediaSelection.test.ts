import { expect, test } from 'vitest'
import { computed, shallowRef, toValue } from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { MAX_DOWNLOAD_BATCH_SIZE } from '../../features/downloads/constants'
import { normalizeDownloadBatch } from '../../features/downloads/utils/requests'
import { usePageMediaSelection } from '../../features/media-selection/composables/usePageMediaSelection'
import {
  createMediaSelectionRows,
  createQuickDownloadRequests,
  createSelectedDownloadRequests,
  setMediaChecked,
} from '../../features/media-selection/utils/selection'
import { normalizeVariants } from '../../utils/video/variants'
import { stubGlobals } from '../helpers/globals'
import type { MediaSelectionState } from '../../features/media-selection/types'
import type { MediaPost } from '../../types/video'

/**
 * Creates a captured post with shared media IDs to expose cross-post collisions.
 *
 * @param id - Post identifier used in expected download requests.
 * @param count - Number of downloadable videos to include.
 * @returns A post with two qualities and complete filename metadata.
 */
function createPost(id: string, count = 1): MediaPost {
  return {
    id,
    author: `author${id}`,
    createdAt: '2026-10-05T00:00:00.000Z',
    text: '',
    media: Array.from({ length: count }, (_, index) => ({
      id: `shared-media-${index}`,
      hasHls: false,
      variants: normalizeVariants([
        {
          url: `https://video.twimg.com/${id}/${index}/1920x1080/video.mp4`,
          bitrate: 4000000,
        },
        {
          url: `https://video.twimg.com/${id}/${index}/640x360/video.mp4`,
          bitrate: 300000,
        },
      ]),
    })),
  }
}

/**
 * Creates independent selection state for each behavior test.
 *
 * @returns Selection state with every downloadable video initially included.
 */
function createSelection(): MediaSelectionState {
  return {
    variantUrlByKey: {},
    excludedKeys: [],
  }
}

test('page batches include multiple posts while preserving media positions and metadata', () => {
  const rows = createMediaSelectionRows(
    [createPost('123', 2), createPost('456')],
    'highest',
    createSelection(),
  )
  const requests = createSelectedDownloadRequests(rows)

  expect(
    requests.map(request => [request.postId, request.mediaIndex]),
  ).toStrictEqual([
    ['123', 1],
    ['123', 2],
    ['456', 1],
  ])
  expect(requests[2]?.author).toBe('author456')
  expect(requests[2]?.createdAt).toBe('2026-10-05T00:00:00.000Z')
  expect(
    normalizeDownloadBatch({ type: 'download-videos', requests })?.length,
  ).toBe(3)
})

test('post and media selection changes affect one shared page selection without ID collisions', () => {
  const posts = [createPost('123', 2), createPost('456', 2)]
  const original = createSelection()
  const excludedPost = setMediaChecked(original, ['123:1', '123:2'], false)
  const restoredMedia = setMediaChecked(excludedPost, ['123:2'], true)
  const rows = createMediaSelectionRows(posts, 'highest', restoredMedia)

  expect(rows.filter(row => row.checked).map(row => row.key)).toStrictEqual([
    '123:2',
    '456:1',
    '456:2',
  ])
  expect(original.excludedKeys).toStrictEqual([])
  expect(excludedPost.excludedKeys).toStrictEqual(['123:1', '123:2'])
})

test('clear and select all use visible row keys without losing hidden post selections', () => {
  const posts = [createPost('123'), createPost('456')]
  const state = setMediaChecked(createSelection(), ['123:1'], false)
  const visibleRows = createMediaSelectionRows([posts[1]!], 'highest', state)
  const cleared = setMediaChecked(
    state,
    visibleRows.map(row => row.key),
    false,
  )

  expect(
    createSelectedDownloadRequests(
      createMediaSelectionRows(posts, 'highest', cleared),
    ).length,
  ).toBe(0)
  const selected = setMediaChecked(
    cleared,
    visibleRows.map(row => row.key),
    true,
  )

  expect(
    createSelectedDownloadRequests(
      createMediaSelectionRows(posts, 'highest', selected),
    ).map(request => request.postId),
  ).toStrictEqual(['456'])
})

test('manual quality is shared by page and single-media requests and is scoped to its post', () => {
  const posts = [createPost('123'), createPost('456')]
  const manualUrl = posts[0]!.media[0]!.variants[1]!.url
  const selection = {
    ...createSelection(),
    variantUrlByKey: { '123:1': manualUrl },
  }
  const rows = createMediaSelectionRows(posts, 'highest', selection)
  const pageRequests = createSelectedDownloadRequests(rows)
  const singleRequest = createSelectedDownloadRequests(rows, {
    postId: '123',
    mediaIndex: 1,
  })

  expect(pageRequests[0]?.url).toBe(manualUrl)
  expect(singleRequest[0]?.url).toBe(manualUrl)
  expect(rows[1]?.variant?.height).toBe(1080)
  expect(createQuickDownloadRequests(posts[0], 'highest')[0]?.url).toBe(
    posts[0]?.media[0]?.variants[0]?.url,
  )
  expect(selection.variantUrlByKey['123:1']).toBe(manualUrl)
})

test('single-media actions still download an unchecked video without selecting it', () => {
  const selection = setMediaChecked(createSelection(), ['123:1'], false)
  const rows = createMediaSelectionRows(
    [createPost('123'), createPost('456')],
    'highest',
    selection,
  )

  expect(
    createSelectedDownloadRequests(rows).map(request => request.postId),
  ).toStrictEqual(['456'])
  expect(
    createSelectedDownloadRequests(rows, { postId: '123', mediaIndex: 1 }).map(
      request => request.postId,
    ),
  ).toStrictEqual(['123'])
  expect(rows[0]?.checked).toBe(false)
})

test('HLS-only media stays visible but never joins page or single-media requests', () => {
  const post = createPost('123')

  post.media.push({ id: 'hls-only', hasHls: true, variants: [] })
  const rows = createMediaSelectionRows([post], 'highest', createSelection())

  expect(rows.length).toBe(2)
  expect(rows[1]?.checked).toBe(false)
  expect(createSelectedDownloadRequests(rows).length).toBe(1)
  expect(
    createSelectedDownloadRequests(rows, { postId: '123', mediaIndex: 2 }),
  ).toStrictEqual([])
})

test('changed or removed quality URLs fall back to the current saved preference', () => {
  const selection = {
    ...createSelection(),
    variantUrlByKey: { '123:1': 'https://video.twimg.com/old.mp4' },
  }
  const rows = createMediaSelectionRows(
    [createPost('123')],
    'smallest',
    selection,
  )

  expect(rows[0]?.variant?.height).toBe(360)
})

test('page filtering never submits hidden posts even when their selection is remembered', () => {
  const rows = createMediaSelectionRows([createPost('456')], 'highest', {
    ...createSelection(),
    variantUrlByKey: { '123:1': 'https://video.twimg.com/hidden.mp4' },
  })

  expect(
    createSelectedDownloadRequests(rows).map(request => request.postId),
  ).toStrictEqual(['456'])
  expect(createSelectedDownloadRequests(rows, { postId: '123' })).toStrictEqual(
    [],
  )
})

test('over-limit selections remain intact and fail validation instead of silently dropping videos', () => {
  const posts = Array.from(
    { length: MAX_DOWNLOAD_BATCH_SIZE + 1 },
    (_, index) => createPost(String(index + 1)),
  )
  const rows = createMediaSelectionRows(posts, 'highest', createSelection())
  const requests = createSelectedDownloadRequests(rows)

  expect(requests.length).toBe(MAX_DOWNLOAD_BATCH_SIZE + 1)
  expect(rows.filter(row => row.checked).length).toBe(
    MAX_DOWNLOAD_BATCH_SIZE + 1,
  )
  expect(
    normalizeDownloadBatch({ type: 'download-videos', requests }),
  ).toBeUndefined()
  const withinLimit = setMediaChecked(createSelection(), [rows[0]!.key], false)
  const accepted = createSelectedDownloadRequests(
    createMediaSelectionRows(posts, 'highest', withinLimit),
  )

  expect(accepted.length).toBe(MAX_DOWNLOAD_BATCH_SIZE)
  expect(
    normalizeDownloadBatch({ type: 'download-videos', requests: accepted })
      ?.length,
  ).toBe(MAX_DOWNLOAD_BATCH_SIZE)
})

test('a single visible video uses its chosen quality without resetting the batch selection', () => {
  stubGlobals({ computed, shallowRef, toValue })
  const post = createPost('123')
  const other = createPost('456')
  const posts = shallowRef([post, other])
  const selection = usePageMediaSelection({ posts, quality: 'highest' })
  const url = 'https://video.twimg.com/123/0/640x360/video.mp4'

  selection.setVariantUrl('123:1', url)
  selection.setRowChecked('123:1', false)
  expect(selection.isSingleItem.value).toBe(false)
  expect(selection.onlySelectedRow.value?.post.id).toBe('456')

  posts.value = [post]
  expect(selection.isSingleItem.value).toBe(true)
  expect(selection.createRequests().map(request => request.url)).toEqual([url])

  posts.value = [post, other]
  expect(selection.createRequests().map(request => request.postId)).toEqual([
    '456',
  ])
})

test('an unavailable item stays visible alongside the only downloadable video', () => {
  stubGlobals({ computed, shallowRef, toValue })
  const post = createPost('123')

  post.media.push({
    id: 'deleted',
    kind: MEDIA_KINDS.photo,
    hasHls: false,
    variants: [],
    unavailableReason: 'Deleted',
  })
  const selection = usePageMediaSelection({ posts: [post], quality: 'highest' })

  expect(selection.isSingleItem.value).toBe(false)
  expect(selection.downloadableCount.value).toBe(1)
  selection.setAllChecked(false)
  expect(selection.createRequests()).toEqual([])
})

test('post summaries omit unavailable media and preserve empty broadcast groups', () => {
  stubGlobals({ computed, shallowRef, toValue })
  const post = createPost('123', 2)

  post.media.push({ id: 'hls', hasHls: true, variants: [] })
  const selection = usePageMediaSelection({
    posts: [post, createPost('456', 0)],
    quality: 'highest',
  })

  selection.setRowChecked('123:1', false)
  expect(selection.groups.value[0]).toMatchObject({
    downloadableCount: 2,
    selectedCount: 1,
    checked: 'indeterminate',
  })
  expect(selection.groups.value[1]).toMatchObject({
    downloadableCount: 0,
    selectedCount: 0,
    checked: false,
    rows: [],
  })
  selection.setAllChecked(true, '123')
  expect(selection.groups.value[0]?.checked).toBe(true)
})

test('combined quality selection applies saved caps, preserves MP4 ties and submits the exact HLS bitrate', () => {
  const post = createPost('123')
  const media = post.media[0]!

  media.kind = 'video'
  media.hasHls = true
  const low = { width: 720, height: 1280, bitrate: 900000 }
  const high = { width: 2160, height: 3840, bitrate: 8000000 }
  const choices = new Map([
    [
      '123:1:shared-media-0',
      [
        low,
        { ...low, bitrate: 800000 },
        high,
        { width: 1920, height: 1080, bitrate: 4000000 },
      ],
    ],
  ])
  const best = createQuickDownloadRequests(post, 'highest', choices)

  expect(best).toMatchObject([{ type: 'download-hls', rendition: high }])
  expect(createQuickDownloadRequests(post, '1080p', choices)[0]?.type).toBe(
    'download-video',
  )
  expect(createQuickDownloadRequests(post, '720p', choices)).toMatchObject([
    { type: 'download-hls', rendition: low },
  ])
  expect(createQuickDownloadRequests(post, 'smallest', choices)[0]?.type).toBe(
    'download-video',
  )
  const rows = createMediaSelectionRows(
    [post],
    'highest',
    { variantUrlByKey: { '123:1': 'hls:720x1280:800000' }, excludedKeys: [] },
    choices,
  )

  expect(rows[0]?.variants).toHaveLength(6)
  const selected = createSelectedDownloadRequests(rows)

  expect(selected).toMatchObject([
    { type: 'download-hls', rendition: { ...low, bitrate: 800000 } },
  ])
  expect(
    normalizeDownloadBatch({ type: 'download-videos', requests: selected }),
  ).toMatchObject([{ type: 'download-hls' }])
})

test('history initially selects only unsaved media and allows reselection', () => {
  stubGlobals({ computed, shallowRef, toValue })
  const selection = usePageMediaSelection({
    posts: [createPost('123', 3)],
    quality: 'highest',
    completedMedia: [1],
  })

  expect(selection.createRequests().map(item => item.mediaIndex)).toEqual([
    2, 3,
  ])
  selection.setRowChecked('123:1', true)
  expect(selection.selectedCount.value).toBe(3)
})
