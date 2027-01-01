import { expect, test } from 'vitest'
import { shallowRef } from 'vue'
import { useBookmarkSelection } from '~/features/bookmarks/composables/useBookmarkSelection'
import {
  buildBackup,
  parseBackup,
  planRestore,
} from '~/features/bookmarks/utils/backup'
import {
  createPageTracker,
  parseBookmarkPage,
} from '~/features/bookmarks/utils/capture'
import { buildVisibleBookmarks } from '~/features/bookmarks/utils/display'
import { createFilters, planGroups } from '~/features/bookmarks/utils/query'
import {
  commit,
  createAccount,
  openLibrary,
  queryLibrary,
  readFilteredRows,
  readRows,
  savePage,
} from '~/features/bookmarks/utils/repository'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import 'fake-indexeddb/auto'
import type { BookmarkFilters } from '~/features/bookmarks/types'
import type {
  Observation,
  Page,
  Run,
  StoredBookmark,
} from '~/schemas/bookmarks/model'

const viewer = { viewerId: '23', handle: 'alice' }
const group = { name: 'Ｖｕｅ', id: crypto.randomUUID(), createdAt: 2 }
const post: Observation = {
  id: '22',
  author: 'someone',
  userId: '123',
  kind: 'original',
  text: '性能 検索',
  domains: ['docs.example.org'],
  media: [],
  empty: false,
  completeness: 'full',
}
const row: StoredBookmark = {
  ...post,
  media: [],
  order: 0,
  first: 2,
  last: 3,
  groups: [group.id],
}
const page: Page = { posts: [post], skipped: 0, unavailable: [], end: false }
const run: Run = {
  id: crypto.randomUUID(),
  started: 2,
  at: 2,
  pages: 0,
  added: 0,
  updated: 0,
  existing: 0,
  skipped: 0,
  status: 'interrupted',
}
const url = new URL(
  'https://x.com/i/api/graphql/query/Bookmarks?variables=%7B%7D',
)

function response(entries: unknown[]) {
  return {
    data: {
      bookmark_timeline_v2: {
        timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] },
      },
    },
  }
}

function entry(id: string, fields: Record<string, unknown> = {}) {
  return {
    entryId: `tweet-${id}`,
    content: {
      itemContent: {
        tweet_results: {
          result: {
            rest_id: id,
            core: {
              user_results: {
                result: {
                  rest_id: '555',
                  core: { screen_name: 'jack', name: 'Jack' },
                },
              },
            },
            legacy: { full_text: 'summary' },
            ...fields,
          },
        },
      },
    },
  }
}

test('keeps only direct bookmarks, expanded text, unavailable IDs and reference metadata', () => {
  const quoted = entry('24').content.itemContent.tweet_results
  const promoted = {
    ...entry('25'),
    content: { ...entry('25').content, promotedMetadata: {} },
  }
  const result = parseBookmarkPage(
    url,
    response([
      entry('21', {
        quoted_status_result: quoted,
        note_tweet: {
          note_tweet_results: { result: { text: 'a'.repeat(100001) } },
        },
      }),
      entry('22', { retweeted_status_result: quoted }),
      { ...entry('23'), entryId: 'recommendation-23' },
      promoted,
      { entryId: 'module', content: { items: [entry('26')] } },
      {
        entryId: 'tweet-27',
        content: {
          itemContent: {
            tweet_results: { result: { __typename: 'TweetUnavailable' } },
          },
        },
      },
      { content: { cursorType: 'Bottom', value: 'next' } },
    ]),
  )

  expect(result?.posts.map(item => item.id)).toEqual(['21', '22'])
  expect(result?.posts[0]).toMatchObject({
    quoteId: '24',
    name: 'Jack',
    completeness: 'summary',
  })
  expect(result?.posts[0]?.text).toHaveLength(100000)
  expect(result?.posts[1]).toMatchObject({ originalId: '24', kind: 'repost' })
  expect(result).toMatchObject({
    next: 'next',
    end: false,
    unavailable: ['27'],
    skipped: 1,
  })
  expect(parseBookmarkPage(url, response([]))).toBeUndefined()
  expect(
    parseBookmarkPage(url, { errors: [{}], ...response([entry('22')]) }),
  ).toBeUndefined()
  expect(
    parseBookmarkPage(
      new URL('https://x.com/i/api/graphql/q/TweetDetail'),
      response([entry('22')]),
    ),
  ).toBeUndefined()
})

test('matches the final cursor-only Bookmarks response only on the expected continuation', () => {
  const request = new URL(url)

  request.searchParams.set(
    'variables',
    JSON.stringify({
      count: 20,
      cursor: 'last',
      includePromotedContent: false,
    }),
  )
  const top = {
    entryId: 'cursor-top-1',
    content: {
      entryType: 'TimelineTimelineCursor',
      cursorType: 'Top',
      value: 'first',
    },
  }
  const bottom = {
    entryId: 'cursor-bottom-2',
    content: {
      entryType: 'TimelineTimelineCursor',
      cursorType: 'Bottom',
      value: 'last',
    },
  }
  const terminal = parseBookmarkPage(request, response([top, bottom]))!

  expect(terminal).toMatchObject({ cursor: 'last', posts: [], end: true })
  const track = createPageTracker()

  expect(track(terminal)).toBe('gap')
  expect(track({ ...page, next: 'last' })).toBe('continue')

  for (const entries of [
    [top, entry('25'), bottom],
    [bottom],
    [{ entryId: 'module' }, bottom],
    [top, { entryId: 'module' }, bottom],
  ]) {
    const parsed = parseBookmarkPage(request, response(entries))!

    expect(parsed.end).toBe(false)
    expect(track(parsed)).toBe('gap')
  }

  expect(track(terminal)).toBe('end')
  expect(parseBookmarkPage(url, response([top, bottom]))?.end).toBe(false)
  expect(
    parseBookmarkPage(
      request,
      response([
        top,
        { ...bottom, content: { ...bottom.content, value: 'fresh' } },
      ]),
    ),
  ).toMatchObject({ next: 'fresh', end: false })
  const instructions = [
    { type: 'TimelineTerminateTimeline', direction: 'Bottom' },
  ]

  expect(
    parseBookmarkPage(request, {
      data: { bookmark_timeline_v2: { timeline: { instructions } } },
    })?.end,
  ).toBe(true)
  expect(
    parseBookmarkPage(request, {
      data: { bookmark_timeline_v2: { timeline: { instructions: [] } } },
    }),
  ).toBeUndefined()
})

test('accepts overlapping and empty continuations but rejects gaps and cycles', () => {
  const track = createPageTracker()

  expect(track({ ...page, cursor: 'x' })).toBe('gap')
  expect(track({ ...page, next: 'a' })).toBe('continue')
  expect(track({ ...page, next: 'a' })).toBe('duplicate')
  expect(track({ ...page, cursor: 'a', posts: [], next: 'b' })).toBe('continue')
  expect(track({ ...page, cursor: 'b', next: 'a' })).toBe('gap')
  expect(track({ ...page, cursor: 'b', end: true })).toBe('end')
  expect(createPageTracker()(page)).toBe('partial')
})

test('preserves full text, groups and original ordering across scans and stale clears', async () => {
  const account = { ...createAccount(viewer), groups: [group] }
  const seen = new Map<string, string>()
  const first = await savePage(
    account,
    run,
    { ...page, posts: [post, post] },
    seen,
  )

  expect(first.run.added).toBe(1)
  const grouped = await commit(
    first.account,
    planGroups(await readRows(first.account), [group.id]).changed,
  )
  const second = await savePage(
    { ...grouped, handle: 'renamed' },
    { ...run, id: crypto.randomUUID(), started: 100 },
    { ...page, posts: [{ ...post, text: 'x', completeness: 'summary' }] },
    new Map(),
  )

  expect(second.run.existing).toBe(1)
  expect((await readRows(second.account))[0]).toMatchObject({
    first: 2,
    text: post.text,
    groups: [group.id],
  })
  const other = await commit(
    createAccount({ viewerId: '24', handle: 'other' }),
    [{ ...row, groups: [] }],
  )

  await expect(commit(grouped, [row])).rejects.toThrow('changed')
  await commit(second.account, [], [], new Map(), true)
  await expect(commit(second.account, [row])).rejects.toThrow('changed')
  expect(await readRows(other)).toHaveLength(1)
  expect(
    await (await openLibrary()).get('accounts', viewer.viewerId),
  ).toBeUndefined()
})

test('search, date and group filters share a stable 63-item selection across pages', async () => {
  const rows = Array.from({ length: 63 }, (_, i) => ({
    ...row,
    id: String(100 + i),
    order: i,
  }))
  const account = await commit(
    { ...createAccount({ viewerId: '35', handle: 'tester' }), groups: [group] },
    rows,
  )
  const query = (overrides: Partial<BookmarkFilters> = {}) =>
    queryLibrary(
      account,
      { ...createFilters(), ...overrides },
      new Map(),
      new AbortController().signal,
    )

  expect((await query()).counts.get(group.id)).toBe(63)
  const search = await query({ query: 'ＶUE @Someone 性能 検索 example.org' })

  expect(search.ids).toEqual(rows.map(item => item.id))
  const direct = await query({ query: 'https://x.com/x/status/103' })

  expect(direct.ids).toEqual(['103'])
  expect(direct.counts.get(group.id)).toBe(63)
  const excluded = await query({
    query: 'https://twitter.com/x/status/103/photo/1',
    state: 'ungrouped',
  })

  expect(excluded.ids).toEqual([])
  expect(excluded.counts.get(group.id)).toBe(63)
  expect((await query({ query: '@some' })).ids).toEqual([])
  expect((await query({ date: 'published', from: '2025-01-01' })).ids).toEqual(
    [],
  )
  const selected = new Set(search.ids)

  selected.delete('101')
  selected.delete('162')
  const updated = await commit(account, [{ ...row, id: '200' }])

  expect(await readRows(updated, [...selected])).toHaveLength(61)
  const full = {
    ...row,
    groups: Array.from({ length: 12 }, () => crypto.randomUUID()),
  }

  expect(planGroups([full, row], [group.id])).toEqual({
    changed: [],
    skipped: 1,
    existing: 1,
  })
  expect(planGroups([row], [group.id], true).changed[0]?.groups).toEqual([])
})

test('keeps filtered IDs and membership counts across search chunks and bulk edits', async () => {
  const other = { ...group, id: crypto.randomUUID(), name: 'QA' }
  const rows = Array.from({ length: 263 }, (_, order) => ({
    ...row,
    order,
    id: String(order + 1000),
    groups: order % 2 ? [group.id] : [group.id, other.id],
  }))
  const account = await commit(
    {
      ...createAccount({ viewerId: '974', handle: 'qa' }),
      groups: [group, other],
    },
    rows,
  )
  const filters = {
    ...createFilters(),
    query: '@someone example.org',
    groups: [group.id, other.id],
    allGroups: true,
  }
  const signal = new AbortController().signal
  const { ids } = await queryLibrary(account, filters, new Map(), signal)

  expect(ids).toEqual(
    rows.filter(item => item.order % 2 === 0).map(item => item.id),
  )
  const selected = ids.filter(id => id !== '1250')
  const plan = planGroups(await readRows(account, selected), [other.id], true)
  const updated = await commit(account, plan.changed)
  const result = await queryLibrary(updated, filters, new Map(), signal)

  expect(result.ids).toEqual(['1250'])
  expect(result.counts.get(group.id)).toBe(263)
  expect(result.counts.get(other.id)).toBe(1)
  await expect(readRows(account)).rejects.toThrow('changed')
})

test('round trips volumes without live sources, preserves empty groups and rejects corrupt metadata', async () => {
  const account = {
    ...createAccount(viewer),
    groups: [group, { ...group, id: crypto.randomUUID(), name: 'empty' }],
  }
  const parts = buildBackup(
    account,
    [
      { ...row, expires: 1, run: 'local-only', text: '中'.repeat(200) },
      { ...row, id: '32', text: '日'.repeat(200) },
    ],
    'all',
    1500,
  )

  expect(parts).toHaveLength(2)
  expect(parts.every(blob => blob.size <= 1500)).toBe(true)
  const backup = await parseBackup(parts.toReversed())

  expect(backup.groups).toHaveLength(2)
  expect(JSON.stringify(backup.entries)).not.toContain('local-only')
  await expect(parseBackup(parts.slice(1))).rejects.toThrow('#1')
  await expect(parseBackup([...parts, ...parts])).rejects.toThrow()
  const [file] = buildBackup(account, [row], BOOKMARK_SCOPES.selected)

  if (!file) {
    throw new Error('missing export')
  }

  const raw = JSON.parse(await file.text())

  expect(raw.groups).toHaveLength(1)

  for (const mutation of [
    { version: 5 },
    { count: 2 },
    { entries: [{ ...raw.entries[0], url: 'https://example.com' }] },
    { entries: [{ ...raw.entries[0], groups: [crypto.randomUUID()] }] },
    {
      entries: [
        {
          ...raw.entries[0],
          media: [{ url: 'https://video.twimg.com/fake.mp4' }],
        },
      ],
    },
  ]) {
    await expect(
      parseBackup([new Blob([JSON.stringify({ ...raw, ...mutation })])]),
    ).rejects.toThrow()
  }
})

test('merges same names and previews differing full texts without destructive replacement', async () => {
  const account = { ...createAccount(viewer), groups: [group] }
  const backup = await parseBackup(buildBackup(account, [row], 'all'))
  const local = {
    ...account,
    groups: [{ ...group, id: crypto.randomUUID(), name: 'vue' }],
  }
  const previous = { ...row, groups: [], text: 'local' }
  const plan = planRestore(local, [previous], backup)

  expect(plan.conflicts).toHaveLength(1)
  expect(plan.account.groups).toHaveLength(1)
  expect(plan.rows[0]?.text).toBe('local')
  expect(
    planRestore(local, [previous], backup, new Set(['22'])).rows[0]?.text,
  ).toBe(row.text)
  expect(planRestore(account, [row], backup).duplicates).toBe(1)
  expect(
    planRestore(account, [{ ...row, completeness: 'summary' }], backup)
      .enriched,
  ).toBe(1)
  expect(() => planRestore({ ...account, viewerId: '1' }, [], backup)).toThrow(
    'mismatch',
  )
})

test('restores portable group IDs and remaps only IDs that another name occupies', async () => {
  const empty = { ...group, name: 'empty', id: crypto.randomUUID() }
  const backup = await parseBackup(
    buildBackup(
      { ...createAccount(viewer), groups: [group, empty] },
      [row],
      'all',
    ),
  )
  const fresh = planRestore(createAccount(viewer), [], backup)

  expect(fresh.account.groups).toEqual([group, empty])
  expect(fresh.rows[0]?.groups).toEqual([group.id])
  const local = {
    ...createAccount(viewer),
    groups: [{ ...group, name: 'other' }],
  }
  const merged = planRestore(local, [], backup)
  const imported = merged.account.groups.find(item => item.name === group.name)

  expect(imported?.id).toBeDefined()
  expect(imported?.id).not.toBe(group.id)
  expect(merged.rows[0]?.groups).toEqual([imported?.id])
  expect(merged.account.groups).toContainEqual(empty)
})

test('reimporting a backup skips duplicate writes but verifies the revision and preserves new empty groups', async () => {
  const account = {
    ...createAccount({ viewerId: '789', handle: 'alice' }),
    groups: [group],
  }
  const saved = await commit(account, [row])
  const backup = await parseBackup(buildBackup(saved, [row], 'all'))
  const plan = planRestore(saved, await readRows(saved), backup)

  expect(plan.duplicates).toBe(1)
  expect(plan.rows).toEqual([])
  const repeated = await commit(plan.account, plan.rows)

  expect(repeated.revision).toBe(saved.revision)
  const empty = { ...group, id: crypto.randomUUID(), name: 'new empty group' }
  const withEmpty = planRestore(repeated, await readRows(repeated), {
    ...backup,
    groups: [group, empty],
    groupCount: 2,
  })
  const updated = await commit(withEmpty.account, withEmpty.rows)

  expect(updated.groups).toEqual([group, empty])
  expect(updated.revision).not.toBe(saved.revision)
  await expect(commit(plan.account, plan.rows)).rejects.toThrow('changed')
})

test('filtered export uses the visible text while the list still has the previous query', async () => {
  const account = await commit(
    createAccount({ viewerId: '947', handle: 'owner' }),
    [
      { ...row, id: '41', text: 'previous' },
      { ...row, id: '42', text: 'current' },
    ],
  )
  const filters = { ...createFilters(), query: 'previous' }

  expect(
    (await readFilteredRows(account, filters, 'current', new Map())).map(
      item => item.id,
    ),
  ).toEqual(['42'])
  expect(await readFilteredRows(account, filters, 'absent', new Map())).toEqual(
    [],
  )
  expect(filters.query).toBe('previous')
  await commit(account, [{ ...row, id: '43', text: 'current' }])
  await expect(
    readFilteredRows(account, filters, 'current', new Map()),
  ).rejects.toThrow('changed')
})

test('visible rows keep account group order and first occurrence of each media kind', () => {
  const other = { ...group, id: 'other' }
  const photo = { source: '22', kind: 'photo' as const, manual: false }
  const item = {
    ...row,
    groups: [other.id, group.id],
    media: [photo, { ...photo, kind: 'video' as const }, photo],
  }

  expect(buildVisibleBookmarks([item], [group, other])).toEqual([
    {
      row: item,
      groups: [group, other],
      mediaCounts: [
        ['photo', 2],
        ['video', 1],
      ],
    },
  ])
})

test('selecting all freezes the current result and deselecting a page keeps other pages', () => {
  const ids = shallowRef([row.id, '99'])
  const rows = shallowRef([row])
  const selection = useBookmarkSelection({ ids, rows })

  selection.selectAll()
  ids.value.push('100')
  expect(selection.pageChecked.value).toBe(true)
  selection.select(rows.value, false)
  expect([...selection.selected.value]).toEqual(['99'])
  rows.value = [{ ...row, id: '99' }]
  expect(selection.pageChecked.value).toBe(true)
  selection.clearSelection()
  expect(selection.pageChecked.value).toBe(false)
})
