import { expect, test, vi } from 'vitest'
import { getCommandGroups } from '~/features/command-palette/commands'
import { findMatch, normalizeQuery } from '~/features/command-palette/search'
import {
  DEFAULT_SHORTCUT,
  getShortcutError,
  guardComposition,
  isShortcut,
  matchesShortcut,
} from '~/features/command-palette/shortcut'

const { activeLocale, sendMessage } = vi.hoisted(() => ({
  activeLocale: { value: 'zh-CN' },
  sendMessage: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage } },
}))
vi.mock('~/utils/language', () => ({
  activeLocale,
}))
vi.mock('#i18n', async () => import('~/locales/index'))

const page = {
  count: 0,
  canEditNote: false,
  hasHistory: false,
  openMedia: vi.fn(),
}
const profile = {
  ...page,
  profile: 'example',
  canEditNote: true,
  count: 3,
  hasHistory: true,
}

test('only shows actions for current targets and enabled features in group order', () => {
  const groups = getCommandGroups(profile, '')

  expect(groups.map(group => group.items.map(item => item.id))).toEqual([
    ['visibility', 'note', 'archive', 'media'],
    ['history'],
    ['downloads', 'bookmarks', 'settings', 'shortcuts', 'changelog', 'help'],
  ])
  expect(groups[0]?.items.at(-1)?.count).toBe(3)
  expect(getCommandGroups(page, '').map(group => group.heading)).toEqual([
    groups[2]?.heading,
  ])
  expect(
    getCommandGroups({ ...page, profile: 'guest' }, '')[0]?.items.map(
      item => item.id,
    ),
  ).toEqual(['visibility', 'archive'])
  expect(sendMessage).not.toHaveBeenCalled()
})

test('support searches reuse About without promoting it for empty or ordinary settings queries', async () => {
  sendMessage.mockResolvedValue({ ok: true })

  try {
    for (const [locale, query] of [
      ['zh-CN', '赞助'],
      ['zh-CN', 'zan zhu'],
      ['zh-TW', '贊助'],
      ['ja', '支援'],
      ['ko', '후원'],
      ['en', 'Support the project'],
      ['en', 'Sponsor'],
      ['en', 'PATREON'],
    ] as const) {
      activeLocale.value = locale
      const matches = getCommandGroups(page, query).flatMap(
        group => group.items,
      )

      expect(matches.map(item => item.id)).toEqual(['settings-about'])
      expect(matches[0]?.label).toContain(' · ')
      await matches[0]?.run(new Event('click'))
      expect(sendMessage).toHaveBeenLastCalledWith({
        type: 'open-settings',
        section: 'support',
      })
    }

    const about = getCommandGroups(page, 'about')
      .flatMap(group => group.items)
      .find(item => item.id === 'settings-about')

    await about?.run(new Event('click'))
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'open-settings',
      section: 'about',
    })
    expect(
      getCommandGroups(page, 'pa')
        .flatMap(group => group.items)
        .some(item => item.id === 'settings-about'),
    ).toBe(false)
    expect(
      getCommandGroups(page, 'settings')
        .flatMap(group => group.items)
        .find(item => item.id === 'settings-about')?.label,
    ).toBe('About')
    expect(
      getCommandGroups(page, '', { 'settings-about': 99 })
        .flatMap(group => group.items)
        .some(item => item.id === 'settings-about'),
    ).toBe(false)
  } finally {
    activeLocale.value = 'zh-CN'
    sendMessage.mockClear()
  }
})

test('matches generated Chinese syllables, initials and mixed prefixes with character offsets', () => {
  for (const locale of ['zh-CN', 'zh-TW']) {
    activeLocale.value = locale

    for (const [query, rank, start] of [
      ['zhanghaokejianxing', 3, 0],
      ['KJX', 4, 2],
      ['zhanghao kjx', 5, 0],
      ['shadowban', 2, 0],
    ] as const) {
      expect(getCommandGroups(profile, query)[0]?.items[0]).toMatchObject({
        id: 'visibility',
        rank,
        start,
      })
    }
  }

  activeLocale.value = 'zh-CN'
  expect(getCommandGroups(profile, 'llls')[0]?.items[0]?.id).toBe('history')
  expect(getCommandGroups(profile, 'kuozhan sz')[0]?.items[0]?.id).toBe(
    'settings',
  )
  expect(getCommandGroups(page, 'missingcommand')).toEqual([])
  expect(findMatch('Page media', normalizeQuery('ME DIA'), [])).toEqual({
    rank: 1,
    start: 5,
    end: 10,
  })
})

test('resolves search-only settings links and executes the selected profile action', async () => {
  sendMessage.mockResolvedValue({ ok: true })
  const results = getCommandGroups(profile, '设置').flatMap(
    group => group.items,
  )

  await results
    .find(item => item.id === 'settings-player')
    ?.run(new Event('click'))
  expect(sendMessage).toHaveBeenCalledWith({
    type: 'open-settings',
    section: 'player',
  })
  await getCommandGroups(profile, 'note')[0]?.items[0]?.run(new Event('click'))
  expect(sendMessage).toHaveBeenCalledWith({
    type: 'open-profile-note',
    author: 'example',
  })
})

test('matches physical Option keys and skips composition, repeats and reserved shortcuts', () => {
  const event = {
    altKey: true,
    code: 'KeyK',
    key: '˚',
    isComposing: false,
    repeat: false,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  }

  expect(matchesShortcut(event, DEFAULT_SHORTCUT)).toBe(true)

  for (const flag of [
    'isComposing',
    'repeat',
    'defaultPrevented',
    'ctrlKey',
    'metaKey',
    'shiftKey',
  ]) {
    expect(matchesShortcut({ ...event, [flag]: true }, DEFAULT_SHORTCUT)).toBe(
      false,
    )
  }

  expect(isShortcut('Alt+Shift+J')).toBe(true)

  for (const key of [
    'Alt+O',
    'Alt+D',
    'K',
    'Ctrl+K',
    'Alt+Enter',
    'Alt+Shift+Enter',
    undefined,
  ]) {
    expect(isShortcut(key)).toBe(false)
  }
})

test('matches complete localized settings names, syllables and multi-word aliases', () => {
  for (const [locale, query, id] of [
    ['zh-CN', '下载设置', 'settings-downloads'],
    ['zh-CN', '播放器设置', 'settings-player'],
    ['zh-CN', '浏览历史设置', 'settings-browsing-history'],
    ['zh-CN', '快捷键设置', 'shortcuts'],
    ['zh-CN', 'xiazai shezhi', 'settings-downloads'],
    ['zh-CN', 'xzsz', 'settings-downloads'],
    ['zh-CN', 'liulanls sz', 'settings-browsing-history'],
    ['zh-CN', 'keyboard shortcuts', 'shortcuts'],
    ['zh-TW', '快速鍵設定', 'shortcuts'],
    ['zh-TW', 'kuaisu jian she ding', 'shortcuts'],
    ['en', 'player settings', 'settings-player'],
  ] as const) {
    activeLocale.value = locale
    expect(getCommandGroups(page, query)[0]?.items[0]?.id).toBe(id)
  }

  activeLocale.value = 'zh-CN'
})

test('leaves candidate keys to the IME while allowing normal dialog shortcuts', () => {
  const stopPropagation = vi.fn()

  for (const key of ['Enter', 'Escape', 'ArrowDown', 'ArrowUp']) {
    guardComposition({ key, isComposing: true, stopPropagation })
    expect(stopPropagation).toHaveBeenCalledOnce()
    stopPropagation.mockClear()
    guardComposition({ key, isComposing: false, stopPropagation })
    expect(stopPropagation).not.toHaveBeenCalled()
    guardComposition({ key, isComposing: false, stopPropagation }, true)
    expect(stopPropagation).toHaveBeenCalledOnce()
    stopPropagation.mockClear()
  }
})

test('distinguishes reserved keys from unsupported shortcut formats', () => {
  expect(getShortcutError('Alt+O')).toBe('commandPalette.conflict')
  expect(getShortcutError('Alt+1')).toBe('commandPalette.conflict')
  expect(getShortcutError('Alt+Shift+1')).toBeUndefined()
  expect(getShortcutError('Ctrl+K')).toBe('commandPalette.unsupported')
  expect(getShortcutError('Alt+Enter')).toBe('commandPalette.unsupported')
})

test('limits clipboard formats to search and dispatches actions for the main post', async () => {
  const post = {
    links: { clean: 'canonical', markdown: 'md', fx: 'fx', vx: 'vx' },
    text: 'body',
    reader: vi.fn(),
    card: vi.fn(),
    assistant: vi.fn(),
    isRead: false,
    toggleRead: vi.fn(),
  }
  const context = { ...page, post }
  const event = new Event('keydown')
  const items = getCommandGroups(context, '')[0]!.items

  expect(items.map(row => row.id)).toEqual([
    'clean',
    'text',
    'reader',
    'card',
    'translate',
    'summary',
    'read',
  ])

  for (const item of items.slice(2)) {
    await item.run(event)
  }

  expect(post.reader).toHaveBeenCalledWith(event)
  expect(post.card).toHaveBeenCalledWith(event)
  expect(post.assistant.mock.calls).toEqual([
    [event, 'translate'],
    [event, 'summary'],
  ])
  expect(post.toggleRead).toHaveBeenCalledWith(event)
  expect(
    getCommandGroups(context, '复制')[0]?.items.map(item => item.id),
  ).toEqual(['clean', 'markdown', 'fx', 'vx', 'text'])
  expect(getCommandGroups(context, 'fztzzw')[0]?.items[0]?.id).toBe('text')
  expect(getCommandGroups(page, '正文')).toEqual([])
  post.isRead = true
  expect(getCommandGroups(context, '未读')[0]?.items[0]?.id).toBe('unread')
})

test('orders by frequency within relevance and group boundaries only', () => {
  const usage = { media: 5, history: 100, settings: 30, shortcuts: 50 }
  const groups = getCommandGroups(profile, '', usage)

  expect(groups[0]?.items.map(item => item.id)).toEqual([
    'media',
    'visibility',
    'note',
    'archive',
  ])
  expect(groups[1]?.items[0]?.id).toBe('history')
  expect(groups[2]?.items[0]?.id).toBe('shortcuts')
  expect(getCommandGroups(profile, '扩展设置', usage)[0]?.items[0]?.id).toBe(
    'settings',
  )
  expect(getCommandGroups(profile, '', {})[0]?.items[0]?.id).toBe('visibility')
})

test('shows only applicable filter and recording controls and opens the history tab', async () => {
  const context = {
    ...page,
    hasHistory: true,
    historyViewer: '123',
    historyPaused: false,
    cleanup: { enabled: true, toggle: vi.fn() },
    replies: { revealed: false, count: 3, toggle: vi.fn() },
  }
  const items = getCommandGroups(context, '').flatMap(group => group.items)
  const event = new Event('click')

  sendMessage.mockResolvedValueOnce(true)

  for (const id of [
    'showReplies',
    'pauseCleanup',
    'pauseHistory',
    'downloads',
  ]) {
    await items.find(item => item.id === id)!.run(event)
  }

  expect(context.cleanup.toggle).toHaveBeenCalledOnce()
  expect(context.replies.toggle).toHaveBeenCalledOnce()
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'visits-pause',
    viewerId: '123',
    paused: true,
  })
  expect(page.openMedia).toHaveBeenCalledWith('history')
  context.historyPaused = true
  context.cleanup.enabled = false
  context.replies.revealed = true
  expect(
    getCommandGroups(context, '').flatMap(group =>
      group.items.map(item => item.id),
    ),
  ).toEqual(
    expect.arrayContaining(['hideReplies', 'resumeCleanup', 'resumeHistory']),
  )
})
