import { expect, test, vi } from 'vitest'
import { DEFAULT_SHORTCUT } from '~/features/command-palette/constants/shortcuts'
import { getCommandPalette } from '~/features/command-palette/utils/commands'
import {
  findMatch,
  normalizeQuery,
} from '~/features/command-palette/utils/search'
import {
  getShortcutError,
  guardComposition,
  isShortcut,
  matchesShortcut,
} from '~/features/command-palette/utils/shortcut'

const { activeLocale, sendMessage, local } = vi.hoisted(() => ({
  activeLocale: { value: 'zh-CN' },
  sendMessage: vi.fn(),
  local: { set: vi.fn(), remove: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage }, storage: { local } },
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

function getCommandGroups(...args: Parameters<typeof getCommandPalette>) {
  return getCommandPalette(...args).groups
}

test('only shows actions for current targets and enabled features in group order', () => {
  const groups = getCommandGroups(profile, '')

  expect(groups.map(group => group.items.map(item => item.id))).toEqual([
    ['visibility', 'note', 'archive', 'media'],
    ['history', 'downloads', 'bookmarks', 'settings'],
  ])
  expect(groups[0]?.items.at(-1)?.count).toBe(3)
  expect(getCommandGroups(page, '').map(group => group.heading)).toEqual([
    groups[1]?.heading,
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
  expect(groups[1]?.items[1]?.id).toBe('settings')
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
  const items = ['', '暂停'].flatMap(query =>
    getCommandGroups(context, query).flatMap(group => group.items),
  )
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
    ['', '恢复'].flatMap(query =>
      getCommandGroups(context, query).flatMap(group =>
        group.items.map(item => item.id),
      ),
    ),
  ).toEqual(
    expect.arrayContaining(['hideReplies', 'resumeCleanup', 'resumeHistory']),
  )
})

test('limits bulk reading actions to the current surface and toggles display rules', async () => {
  const reading = { count: 4, revealed: false, mark: vi.fn(), toggle: vi.fn() }
  const visible = () => getCommandGroups({ ...page, reading }, '')[0]!.items

  expect(visible()[0]).toMatchObject({ id: 'markAll', count: 4 })
  await visible()[0]!.run(new Event('click'))
  await visible()[1]!.run(new Event('click'))
  expect(reading.mark).toHaveBeenCalledOnce()
  expect(reading.toggle).toHaveBeenCalledOnce()
  reading.revealed = true
  expect(visible()[1]?.id).toBe('restoreReading')
  reading.count = 0
  expect(visible().map(item => item.id)).not.toContain('markAll')
})

test('uses the existing five-minute ad deadline and suppresses review during observation', async () => {
  const ads = { reviewing: false, canReview: true }
  const items = () =>
    getCommandGroups({ ...page, ads }, 'ads').flatMap(group => group.items)
  const event = new Event('click')
  const start = Date.now()

  await items()
    .find(item => item.id === 'showAds')!
    .run(event)
  const until = local.set.mock.calls[0]![0]['cleanup.reviewUntil']

  expect(until).toBeGreaterThanOrEqual(start + 300000)
  expect(until).toBeLessThanOrEqual(Date.now() + 300000)
  ads.reviewing = true
  await items()
    .find(item => item.id === 'hideAds')!
    .run(event)
  expect(local.remove).toHaveBeenCalledWith('cleanup.reviewUntil')
  ads.reviewing = false
  ads.canReview = false
  expect(items().some(item => item.id === 'showAds')).toBe(false)
  sendMessage.mockResolvedValueOnce({ ok: true })
  await items()
    .find(item => item.id === 'adStatistics')!
    .run(event)
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'open-settings',
    section: 'interface-cleanup/statistics',
  })
})

test('uses one relationship list link and opens activity independently', async () => {
  const items = getCommandGroups(profile, '关注').flatMap(group => group.items)

  expect(items.map(item => item.id)).toEqual([
    'settings-relationships',
    'relationshipChanges',
  ])
  sendMessage.mockResolvedValueOnce({ ok: true })
  await items[1]!.run(new Event('click'))
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'open-settings',
    section: 'relationships/activity',
  })
  expect(
    getCommandGroups(page, '').flatMap(group =>
      group.items.map(item => item.id),
    ),
  ).not.toContain('relationshipChanges')
})

test('shows only other appearance modes when searching', async () => {
  const save = vi.fn()
  const ctx = { ...page, appearance: { mode: 'pageMode' as const, save } }
  const ids = (query: string) =>
    getCommandGroups(ctx, query).flatMap(group => group.items)

  expect(ids('').some(item => item.id === 'darkMode')).toBe(false)
  expect(
    ids('外观')
      .filter(item => item.id.endsWith('Mode'))
      .map(item => item.id)
      .sort(),
  ).toEqual(['darkMode', 'lightMode', 'systemMode'])
  await ids('ssms')
    .find(item => item.id === 'darkMode')!
    .run(new Event('click'))
  expect(save).toHaveBeenCalledWith('darkMode')
})

test('shows only available player actions and changes PiP direction', () => {
  const player = {
    floating: false,
    pip: vi.fn(),
    changeRate: vi.fn(),
    rate: 1.25,
    frame: vi.fn(),
  }
  const items = getCommandGroups({ ...page, player }, '')[0]!.items

  expect(items.map(item => item.id)).toEqual(['pip', 'frame', 'rate'])
  expect(items.at(-1)?.label).toContain('1.25×')
  items.at(-1)?.run(new Event('keydown'))
  expect(player.changeRate).toHaveBeenCalledOnce()
  expect(
    getCommandGroups(
      { ...page, player: { ...player, floating: true, rate: undefined } },
      '',
    )[0]!.items.map(item => item.id),
  ).toEqual(['exitPip', 'frame'])
})

test('keeps a single download for the same video and preserves a separate cover action', () => {
  const post = {
    links: { clean: 'canonical', markdown: 'md', fx: 'fx', vx: 'vx' },
    card: vi.fn(),
    toggleRead: vi.fn(),
    media: {
      id: '123',
      text: '',
      media: [{ kind: 'video' as const, id: '45', variants: [], hasHls: true }],
    },
  }
  const player = {
    postId: '123',
    floating: false,
    video: vi.fn(),
    poster: vi.fn(),
    changeRate: vi.fn(),
  }
  const context = { ...page, post, player, download: vi.fn() }
  const ids = getCommandGroups(context, '').flatMap(group =>
    group.items.map(item => item.id),
  )

  expect(ids).toContain('download')
  expect(ids).toContain('poster')
  expect(ids).not.toContain('video')
  expect(
    getCommandGroups(
      { ...context, player: { ...player, postId: '222' } },
      '',
    ).flatMap(group => group.items.map(item => item.id)),
  ).toContain('video')
})

test('limits reply and photo commands to bound targets and project links to searches', () => {
  const reply = vi.fn()
  const collectPhoto = vi.fn()
  const items = getCommandGroups({ ...page, reply, collectPhoto }, '').flatMap(
    group => group.items,
  )

  expect(items.slice(0, 2).map(item => item.id)).toEqual([
    'reply',
    'collectPhoto',
  ])
  expect(items.some(item => item.id === 'website')).toBe(false)
  const links = getCommandGroups(page, '项目').flatMap(group => group.items)

  expect(links.map(item => item.id)).toEqual([
    'website',
    'repository',
    'feedback',
  ])
  const open = vi.fn()

  vi.stubGlobal('window', { open })

  try {
    for (const link of links) {
      link.run(new Event('keydown'))
    }

    expect(open.mock.calls.map(args => args[0])).toEqual([
      'https://x-toolkit.ntnyq.dev/zh',
      'https://github.com/ntnyq/x-toolkit',
      'https://github.com/ntnyq/x-toolkit/issues/new',
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})

test('binds search-only author commands to the main permalink and preserves long post IDs', async () => {
  const post = {
    links: {
      clean: 'https://x.com/User_1/status/1987654321098765432',
      markdown: '',
      fx: '',
      vx: '',
    },
    card: vi.fn(),
    toggleRead: vi.fn(),
  }
  const context = {
    ...page,
    post,
    bookmarkViewer: '72',
    hasHistory: true,
    historyViewer: '72',
  }
  const actions = (query: string) =>
    getCommandGroups(context, query).flatMap(group => group.items)
  const author = actions('作者')

  expect(author.map(item => item.id)).toEqual([
    'authorHandle',
    'authorProfile',
    'authorPosts',
    'openAuthor',
    'authorHistory',
    'authorDownloads',
    'authorBookmarks',
  ])
  expect(
    actions('').some(
      item => item.id.startsWith('author') || item.id === 'postId',
    ),
  ).toBe(false)
  const writeText = vi.fn()
  const open = vi.fn()

  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.stubGlobal('window', { open })
  sendMessage.mockResolvedValue(true)

  try {
    const event = new Event('keydown')

    await actions('帖子 ID')
      .find(item => item.id === 'postId')
      ?.run(event)

    for (const item of author) {
      await item.run(event)
    }

    expect(writeText.mock.calls).toEqual([
      ['1987654321098765432'],
      ['@User_1'],
      ['https://x.com/User_1'],
    ])
    expect(open).toHaveBeenCalledWith(
      'https://x.com/User_1',
      '_blank',
      'noopener,noreferrer',
    )
    expect(open).toHaveBeenCalledWith(
      'https://x.com/search?q=from%3AUser_1',
      '_blank',
      'noopener,noreferrer',
    )
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'visits-author',
      viewerId: '72',
      author: 'User_1',
    })
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'open-bookmarks',
      viewerId: '72',
      author: 'User_1',
    })
    expect(page.openMedia).toHaveBeenCalledWith('history', 'User_1')
  } finally {
    vi.unstubAllGlobals()
    sendMessage.mockReset()
  }

  post.links.clean = 'https://x.com/i/status/123'
  expect(actions('作者')).toEqual([])
  expect(actions('帖子 ID').map(item => item.id)).toEqual(['postId'])
})

test('offers profile filters without inventing a post or a history account', () => {
  const actions = getCommandGroups(
    { ...page, profile: 'Example' },
    '@example',
  ).flatMap(group => group.items)

  expect(actions.map(item => item.id)).toEqual([
    'authorHandle',
    'authorProfile',
    'authorPosts',
    'authorDownloads',
    'authorBookmarks',
  ])
  expect(getCommandGroups(page, '作者')).toEqual([])
  expect(getCommandGroups({ ...page, profile: 'bad?url' }, '作者')).toEqual([])
})

test('identifies the focused post and avoids a redundant author navigation on their own profile', () => {
  const post = {
    focused: true,
    links: {
      clean: 'https://x.com/Some_user/status/123',
      markdown: '',
      fx: '',
      vx: '',
    },
    card: vi.fn(),
    toggleRead: vi.fn(),
  }
  const ctx = { ...page, post }
  const groups = getCommandGroups(ctx, '')
  const open = vi.fn()

  expect(groups[0]?.heading).toContain('@Some_user')
  expect(groups[0]?.items.filter(item => item.id === 'clean')).toHaveLength(1)
  vi.stubGlobal('window', { open })

  try {
    groups[0]?.items
      .find(item => item.id === 'openPost')
      ?.run(new Event('keydown'))
    expect(open).toHaveBeenCalledWith(
      post.links.clean,
      '_blank',
      'noopener,noreferrer',
    )
  } finally {
    vi.unstubAllGlobals()
  }

  expect(
    getCommandGroups({ ...ctx, profile: 'some_user' }, '作者')
      .flatMap(group => group.items)
      .some(item => item.id === 'openAuthor'),
  ).toBe(false)
  expect(
    getCommandGroups({ ...ctx, post: { ...post, focused: false } }, '')
      .flatMap(group => group.items)
      .some(item => item.id === 'openPost'),
  ).toBe(false)
})

test('caps the default list after ranking and searches every applicable command', () => {
  const context = {
    ...profile,
    post: {
      focused: true,
      links: {
        clean: 'https://x.com/test/status/123',
        markdown: 'md',
        fx: 'fx',
        vx: 'vx',
      },
      text: 'body',
      reader: vi.fn(),
      card: vi.fn(),
      assistant: vi.fn(),
      isRead: false,
      toggleRead: vi.fn(),
    },
    reading: { count: 2, revealed: false, mark: vi.fn(), toggle: vi.fn() },
  }
  const ids = (query: string, usage = {}) =>
    getCommandGroups(context, query, usage).flatMap(group =>
      group.items.map(item => item.id),
    )
  const initial = getCommandPalette(context, '')

  expect(ids(' '.repeat(3))).toHaveLength(12)
  expect(ids('')).not.toContain('markAll')
  expect(ids('', { markAll: 9 })).toContain('markAll')
  expect(ids('设置').length).toBeGreaterThan(12)
  expect(ids('help')).toContain('help')
  expect(ids('')).not.toContain('help')
  expect(getCommandPalette(context, 'no-such-command').total).toBe(
    initial.total,
  )
  expect(getCommandPalette({ ...context, hasHistory: false }, '').total).toBe(
    initial.total - 1,
  )
  expect(
    getCommandPalette({ ...context, post: undefined }, '').total,
  ).toBeLessThan(initial.total)
})
