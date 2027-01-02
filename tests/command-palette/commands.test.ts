import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { SURFACE_MODES } from '~/constants/theme'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { COMMAND_CATEGORIES } from '~/features/command-palette/constants/categories'
import {
  BINDABLE_COMMANDS,
  DEFAULT_SHORTCUT,
} from '~/features/command-palette/constants/shortcuts'
import {
  getCommandAliases,
  parseAliases,
} from '~/features/command-palette/utils/aliases'
import {
  findBindingOwner,
  getCommandBindings,
  getCommandCategory,
  hasBindingConflict,
} from '~/features/command-palette/utils/bindings'
import {
  canKeepOpen,
  findBoundCommand,
  getCommandPalette,
} from '~/features/command-palette/utils/commands'
import {
  getCommandCounts,
  getCommandScope,
  getCommandStats,
  getRecentCommands,
  incrementCommandCounts,
} from '~/features/command-palette/utils/frequency'
import {
  getCommandIds,
  getPinHistory,
  movePin,
} from '~/features/command-palette/utils/pins'
import {
  findMatch,
  normalizeQuery,
} from '~/features/command-palette/utils/search'
import { hasCommandTargetChanged } from '~/features/command-palette/utils/selection'
import {
  getShortcutError,
  guardComposition,
  isShortcut,
  matchesShortcut,
} from '~/features/command-palette/utils/shortcut'
import { MEDIA_VIEWS } from '~/features/media-selection/constants'

const { activeLocale, sendMessage, local } = await vi.hoisted(async () => ({
  activeLocale: (await import('vue')).shallowRef('zh-CN'),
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

test('keeps assistant and appearance commands in ID order before settings links', () => {
  const ids = BINDABLE_COMMANDS.filter(item => !item.isSettings).map(
    item => item.id,
  )
  const expected = [
    'authorBookmarks',
    'clean',
    SURFACE_MODES.darkMode,
    'download',
    'history',
    SURFACE_MODES.lightMode,
    'markAll',
    'openPost',
    SURFACE_MODES.pageMode,
    'pauseCleanup',
    'showReplies',
    ASSISTANT_MODES.summary,
    SURFACE_MODES.systemMode,
    'text',
    ASSISTANT_MODES.translate,
    'unread',
  ]

  expect(ids.filter(id => expected.includes(id))).toEqual(expected)
})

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

      expect(matches.map(item => item.id)).toEqual(['settings-support'])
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
  expect(
    findMatch('AI 总结', 'aizj', [], ['A', 'I', ' ', 'zong', 'jie']),
  ).toMatchObject({
    start: 0,
    end: 5,
  })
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
    ASSISTANT_MODES.translate,
    ASSISTANT_MODES.summary,
    'read',
  ])

  for (const item of items.slice(2)) {
    await item.run(event)
  }

  expect(post.reader).toHaveBeenCalledWith(event)
  expect(post.card).toHaveBeenCalledWith(event)
  expect(post.assistant.mock.calls).toEqual([
    [event, ASSISTANT_MODES.translate],
    [event, ASSISTANT_MODES.summary],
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

test('ranks by current target before global totals without changing relevance or groups', () => {
  const usage = incrementCommandCounts(
    { downloads: 50, settings: 8, bookmarks: 2 },
    getCommandScope(profile),
    'bookmarks',
  )

  expect(usage).toEqual({
    downloads: 50,
    settings: 8,
    bookmarks: 3,
    'profile:bookmarks': 1,
  })
  expect(getCommandGroups(profile, '', usage)[0]?.items[0]?.id).toBe(
    'visibility',
  )
  expect(getCommandGroups(profile, '', usage).at(-1)?.items[0]?.id).toBe(
    'bookmarks',
  )
  expect(getCommandGroups(page, '', usage)[0]?.items[0]?.id).toBe('downloads')

  const tied = incrementCommandCounts(usage, 'profile', 'settings')

  expect(getCommandGroups(profile, '', tied).at(-1)?.items[0]?.id).toBe(
    'settings',
  )
  expect(
    getCommandGroups(profile, '下载', { 'profile:downloads': 100 }).at(-1)
      ?.items[0]?.id,
  ).toBe('settings-downloads')
})

test('keeps media, focused posts and detail pages in fixed categories', () => {
  const post = {
    links: {
      clean: 'https://x.com/example/status/123',
      markdown: '',
      fx: '',
      vx: '',
    },
    card: vi.fn(),
    toggleRead: vi.fn(),
  }
  const focused = { ...profile, post: { ...post, focused: true } }
  const player = {
    ...focused,
    player: { floating: false, changeRate: vi.fn() },
  }
  const usage = { clean: 40, 'focused:card': 1 }

  expect(getCommandPalette(focused, '', usage).groups[0]?.items[0]?.id).toBe(
    'card',
  )
  expect(
    getCommandPalette({ ...page, post }, '', usage).groups[0]?.items[0]?.id,
  ).toBe('clean')
  expect(getCommandScope({ ...page, post })).toBe('post')
  expect(getCommandScope(player)).toBe('player')
  expect(getCommandScope(page)).toBe('general')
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
  expect(page.openMedia).toHaveBeenCalledWith(MEDIA_VIEWS.history)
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
  const ctx = { ...page, appearance: { mode: SURFACE_MODES.pageMode, save } }
  const ids = (query: string) =>
    getCommandGroups(ctx, query).flatMap(group => group.items)

  expect(ids('').some(item => item.id === SURFACE_MODES.darkMode)).toBe(false)
  expect(
    ids('外观')
      .filter(item => item.id.endsWith('Mode'))
      .map(item => item.id)
      .sort(),
  ).toEqual([
    SURFACE_MODES.darkMode,
    SURFACE_MODES.lightMode,
    SURFACE_MODES.systemMode,
  ])
  await ids('ssms')
    .find(item => item.id === SURFACE_MODES.darkMode)!
    .run(new Event('click'))
  expect(save).toHaveBeenCalledWith(SURFACE_MODES.darkMode)
})

test('shows only available player actions and changes PiP direction', () => {
  const player = {
    floating: false,
    pip: vi.fn(),
    changeRate: vi.fn(),
    rate: 1.25,
    currentRate: 1,
    frame: vi.fn(),
  }
  const items = getCommandGroups({ ...page, player }, '')[0]!.items

  expect(items.map(item => item.id)).toEqual(['pip', 'frame', 'rate'])
  expect(items.at(-1)?.label).toContain('1× → 1.25×')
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
      media: [
        { kind: MEDIA_KINDS.video, id: '45', variants: [], hasHls: true },
      ],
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

test('limits the reply command to a bound target and project links to searches', () => {
  const reply = vi.fn()
  const items = getCommandGroups({ ...page, reply }, '').flatMap(
    group => group.items,
  )

  expect(items[0]?.id).toBe('reply')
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
    expect(page.openMedia).toHaveBeenCalledWith(MEDIA_VIEWS.history, 'User_1')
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

  const pinned = getCommandPalette({ ...profile, post }, '', {}, [
    'clean',
    'authorDownloads',
    'visibility',
  ])

  expect(pinned.groups[0]?.items.map(item => item.target)).toEqual([
    groups[0]?.heading,
    '@Some_user',
    '@example',
  ])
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

  expect(initial.matched).toBeUndefined()
  expect(getCommandPalette(context, ' '.repeat(3)).matched).toBeUndefined()
  expect(getCommandPalette(context, 'no-such-command').matched).toBe(0)
  expect(getCommandPalette(context, '设置', {}, ['settings']).matched).toBe(
    ids('设置').length,
  )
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

test('matches synonyms, mixed Han and pinyin, and independent terms on one command', () => {
  try {
    for (const [locale, query, id] of [
      ['zh-CN', 'xianliu', 'visibility'],
      ['zh-CN', '限liu', 'visibility'],
      ['zh-CN', 'ＲＪ', 'shortcuts'],
      ['zh-CN', '收藏夹', 'bookmarks'],
      ['zh-TW', 'shoucangj', 'bookmarks'],
      ['zh-TW', '熱鍵', 'shortcuts'],
      ['en', 'key bindings', 'shortcuts'],
      ['ja', 'ホットキー', 'shortcuts'],
      ['ko', '즐겨찾기', 'bookmarks'],
      ['zh-CN', '下载 @example', 'authorDownloads'],
      ['zh-CN', '@example xzjl', 'authorDownloads'],
      ['zh-CN', 'quality 设置', 'settings-downloads'],
    ] as const) {
      activeLocale.value = locale
      const items = getCommandGroups(profile, query).flatMap(
        group => group.items,
      )

      expect(items.map(item => item.id)).toContain(id)
    }

    expect(getCommandGroups(profile, '热键 下载')).toEqual([])
    expect(getCommandGroups(page, 'xianliu')).toEqual([])
    expect(getCommandGroups(profile, '账号kjx')[0]?.items[0]).toMatchObject({
      id: 'visibility',
      start: 0,
      end: 5,
    })
    expect(getCommandGroups(profile, 'xianliu')[0]?.items[0]).toMatchObject({
      id: 'visibility',
      start: 0,
      end: 0,
    })
  } finally {
    activeLocale.value = 'zh-CN'
  }
})

test('moves available pins ahead of frequency without duplicating or rebinding commands', async () => {
  const pins = [
    'shortcuts',
    'visibility',
    'authorDownloads',
    'bookmarks',
    'bookmarks',
    'unknown',
  ]
  const usage = { downloads: 99, 'profile:downloads': 98 }
  const result = getCommandPalette(profile, '', usage, pins)
  const ids = result.groups.flatMap(group => group.items.map(item => item.id))

  expect(ids.slice(0, 4)).toEqual([
    'shortcuts',
    'visibility',
    'authorDownloads',
    'bookmarks',
  ])
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids).not.toContain('unknown')
  expect(result.total).toBe(getCommandPalette(profile, '').total)
  expect(
    getCommandGroups(page, '', usage, pins)[0]?.items.map(item => item.id),
  ).toEqual(['shortcuts', 'bookmarks'])

  const other = { ...profile, profile: 'another', openMedia: vi.fn() }

  await getCommandGroups(other, '', {}, pins)[0]
    ?.items.find(item => item.id === 'authorDownloads')
    ?.run(new Event('click'))
  expect(other.openMedia).toHaveBeenCalledWith(MEDIA_VIEWS.history, 'another')
  expect(getCommandGroups(profile, '', {}, [])[0]?.items[0]?.id).toBe(
    'visibility',
  )
})

test('keeps search relevance ahead of pins and promotes ties before usage', () => {
  const matches = getCommandGroups(profile, '下载', { downloads: 99 }, [
    'downloads',
  ])
  const links = matches.at(-1)!.items

  expect(links[0]?.id).toBe('settings-downloads')
  expect(links.find(item => item.id === 'downloads')?.isPinned).toBe(true)
  expect(
    getCommandGroups(page, '项目', { website: 12 }, ['feedback'])[0]?.items[0]
      ?.id,
  ).toBe('feedback')
  expect(getCommandGroups(page, 'missingcommand', {}, ['feedback'])).toEqual([])
})

test('keeps explicit pins visible past the ordinary limit and preserves the support action', async () => {
  const ids = getCommandGroups(page, '设置').flatMap(group =>
    group.items.map(item => item.id),
  )
  const pins = ['settings-support', ...ids]
  const items = getCommandGroups(page, '', {}, pins).flatMap(
    group => group.items,
  )

  expect(items.length).toBeGreaterThan(12)
  expect(items.map(item => item.id)).toEqual(pins)
  sendMessage.mockResolvedValue({ ok: true })
  await items[0]?.run(new Event('click'))
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'open-settings',
    section: 'support',
  })
  sendMessage.mockClear()
})

test('validates stored shortcuts against the command catalog, palette trigger and reserved keys', () => {
  const ids = BINDABLE_COMMANDS.map(item => item.id)
  const bindings = getCommandBindings(
    {
      bookmarks: 'Alt+B',
      downloads: 'Alt+B',
      help: 'Alt+K',
      settings: 'Alt+O',
      history: 'Alt+7',
      media: 'Ctrl+X',
      'settings-player': 'Alt+Shift+5',
      unknown: 'Alt+Y',
      clean: ['Alt+C'],
    },
    'Alt+K',
  )

  expect(new Set(ids).size).toBe(ids.length)
  expect(ids).toContain('relationshipChanges')
  expect(ids).not.toContain('settingsSuffix')
  expect(ids).not.toContain('following')
  expect(bindings).toEqual({
    bookmarks: 'Alt+B',
    'settings-player': 'Alt+Shift+5',
  })
  expect(getCommandBindings(null, 'Alt+K')).toEqual({})
  expect(hasBindingConflict(bindings, 'Alt+K', 'Alt+B', 'bookmarks')).toBe(
    false,
  )
  expect(hasBindingConflict(bindings, 'Alt+K', 'Alt+B', 'history')).toBe(true)
  expect(hasBindingConflict(bindings, 'Alt+K', 'Alt+B')).toBe(true)
  expect(hasBindingConflict(bindings, 'Alt+K', 'Alt+K', 'clean')).toBe(true)
  expect(
    hasBindingConflict({ bookmarks: 'Alt+K' }, 'Alt+L', DEFAULT_SHORTCUT),
  ).toBe(true)
})

test('dispatches search-only commands directly with the current verified targets', async () => {
  const openMedia = vi.fn()
  const context = { ...profile, profile: 'current_user', openMedia }

  expect(findBoundCommand(page, 'authorDownloads')).toBeUndefined()
  expect(findBoundCommand(page, 'download')).toBeUndefined()
  expect(findBoundCommand(page, 'not-registered')).toBeUndefined()
  expect(
    findBoundCommand(context, 'authorDownloads')?.run(new Event('keydown')),
  ).toBeUndefined()
  expect(openMedia).toHaveBeenCalledWith(MEDIA_VIEWS.history, 'current_user')
  sendMessage.mockResolvedValue({ ok: true })
  await findBoundCommand(page, 'settings-support')?.run(new Event('keydown'))
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'open-settings',
    section: 'support',
  })
  await findBoundCommand(page, 'settings-player')?.run(new Event('keydown'))
  expect(sendMessage).toHaveBeenLastCalledWith({
    type: 'open-settings',
    section: 'player',
  })
  sendMessage.mockClear()
})

test('preserves pin chronology when moving legacy pins and ignores stale destinations', () => {
  const pins = getCommandIds([
    'downloads',
    null,
    'history',
    'downloads',
    '',
    'bookmarks',
  ])
  const history = getPinHistory(pins, undefined)
  const ordered = movePin(pins, 'downloads', 'bookmarks')

  expect(ordered).toEqual(['history', 'bookmarks', 'downloads'])
  expect(getPinHistory(ordered, history)).toEqual([
    'downloads',
    'history',
    'bookmarks',
  ])
  expect(getPinHistory(['clean', 'bookmarks', 'downloads'], history)).toEqual([
    'clean',
    'downloads',
    'bookmarks',
  ])
  expect(movePin(ordered, 'downloads', 'history')).toEqual(history)
  expect(movePin(ordered, 'removed', 'history')).toBe(ordered)
  expect(movePin(ordered, 'history', 'removed')).toBe(ordered)
})

test('hides commands from pins, search and totals while preserving direct activation', () => {
  const pins = ['authorDownloads', 'downloads', 'bookmarks', 'settings-support']
  const hidden = ['authorDownloads', 'downloads', 'settings-support', 'unknown']
  const palette = getCommandPalette(profile, '', {}, pins, hidden)
  const results = getCommandPalette(profile, '下载', {}, pins, hidden)

  expect(palette.groups[0]?.items.map(item => item.id)).toEqual(['bookmarks'])
  expect(palette.total).toBe(getCommandPalette(profile, '').total - 2)
  expect(results.matched).toBe(getCommandPalette(profile, '下载').matched! - 2)
  expect(
    results.groups
      .flatMap(group => group.items)
      .some(item => hidden.includes(item.id)),
  ).toBe(false)
  expect(
    getCommandPalette(profile, '赞助', {}, pins, hidden)
      .groups.flatMap(group => group.items)
      .some(item => item.id === 'settings-support'),
  ).toBe(false)
  expect(findBoundCommand(profile, 'authorDownloads')?.id).toBe(
    'authorDownloads',
  )
  expect(
    getCommandPalette(profile, '', {}, pins).groups[0]?.items.map(
      item => item.id,
    ),
  ).toEqual(pins)
})

test('locates the exact shortcut owner without conflicting with its own recorder', () => {
  const keys = { bookmarks: 'Alt+B', 'settings-downloads': 'Alt+Shift+D' }

  expect(findBindingOwner(keys, 'Alt+K', 'Alt+B', 'bookmarks')).toBeUndefined()
  expect(findBindingOwner(keys, 'Alt+K', 'Alt+B', 'history')).toBe('bookmarks')
  expect(findBindingOwner(keys, 'Alt+K', 'Alt+Shift+D')).toBe(
    'settings-downloads',
  )
  expect(findBindingOwner(keys, 'Alt+K', 'Alt+K', 'history')).toBe('palette')
  expect(findBindingOwner(keys, 'Alt+K', 'Alt+K')).toBeUndefined()
  expect(findBindingOwner(keys, 'Alt+K', 'Alt+J')).toBeUndefined()
})

test('classifies every shortcut target independently of similarly named settings pages', () => {
  const categories = new Set(
    BINDABLE_COMMANDS.map(item => getCommandCategory(item.id)),
  )

  expect(categories).toEqual(new Set(COMMAND_CATEGORIES))
  expect(getCommandCategory('authorDownloads')).toBe(
    'commandPalette.categoryAuthor',
  )
  expect(getCommandCategory('downloads')).toBe('commandPalette.categoryMedia')
  expect(getCommandCategory('settings-downloads')).toBe(
    'commandPalette.categorySettings',
  )
  expect(getCommandCategory('clean')).toBe('commandPalette.categoryPost')
  expect(getCommandCategory('markAll')).toBe('commandPalette.categoryPage')
  expect(getCommandCategory('bookmarks')).toBe('commandPalette.categoryTools')
})

test('keeps the five most recent distinct commands without storing page data', () => {
  const ids = getRecentCommands(
    [
      'downloads',
      1,
      'clean',
      'bookmarks',
      'clean',
      'media',
      'settings',
      'archive',
    ],
    'clean',
  )

  expect(ids).toEqual(['clean', 'downloads', 'bookmarks', 'media', 'settings'])
  expect(getRecentCommands(ids, 'history')).toEqual([
    'history',
    'clean',
    'downloads',
    'bookmarks',
    'media',
  ])
  expect(getRecentCommands(undefined)).toEqual([])
})

test('resolves recent commands against current targets without duplicating pins or search results', () => {
  const recent = [
    'downloads',
    'authorProfile',
    'clean',
    'settings',
    'bookmarks',
  ]
  const pins = ['bookmarks']
  const hidden = ['settings']
  const result = getCommandPalette(profile, '', {}, pins, hidden, recent)
  const rows = result.groups.flatMap(group => group.items.map(item => item.id))

  expect(result.groups[0]?.items.map(item => item.id)).toEqual(pins)
  expect(result.groups[1]?.items.map(item => item.id)).toEqual([
    'downloads',
    'authorProfile',
  ])
  expect(result.groups[1]?.items[1]).toMatchObject({
    target: '@example',
    isPinned: false,
  })
  expect(new Set(rows).size).toBe(rows.length)
  expect(rows).not.toContain('settings')
  expect(rows).not.toContain('clean')
  expect(result.total).toBe(
    getCommandPalette(profile, '', {}, pins, hidden).total,
  )
  expect(
    getCommandPalette(page, '', {}, [], [], recent)
      .groups.flatMap(group => group.items)
      .some(item => item.id === 'authorProfile'),
  ).toBe(false)
  const search = getCommandPalette(profile, '下载', {}, pins, hidden, recent)
  const expected = getCommandPalette(profile, '下载', {}, pins, hidden)

  expect(search.matched).toBe(expected.matched)
  expect(search.groups.map(group => group.heading)).toEqual(
    expected.groups.map(group => group.heading),
  )
})

test('counts only known global commands once and excludes invalid usage data', () => {
  const counts = getCommandCounts({
    downloads: 12,
    'profile:downloads': 8,
    bookmarks: 4,
    obsolete: 9,
    clean: '4',
    text: -1,
    media: 0.2,
  })

  expect(getCommandStats(counts).map(({ id, count }) => [id, count])).toEqual([
    ['downloads', 12],
    ['bookmarks', 4],
  ])
  expect(getCommandCounts(null)).toEqual({})
  expect(getCommandCounts([])).toEqual({})
})

test('shows current recording and cleanup state before executing the inverse action', () => {
  const context = {
    ...profile,
    historyViewer: '123',
    historyPaused: false,
    cleanup: { enabled: true, toggle: vi.fn() },
  }
  const visible = getCommandPalette(context, '', {}, [
    'pauseHistory',
    'pauseCleanup',
  ])

  expect(visible.groups[0]?.items.map(item => item.status)).toEqual([
    '正在记录',
    '已启用',
  ])
  context.historyPaused = true
  context.cleanup.enabled = false
  const paused = getCommandPalette(context, '', {}, [
    'resumeHistory',
    'resumeCleanup',
  ])

  expect(paused.groups[0]?.items.map(item => item.status)).toEqual([
    '已暂停',
    '已暂停',
  ])
})

test('keeps unavailable matches out of execution, counts and hidden results', () => {
  const result = getCommandPalette(page, '播放倍速')

  expect(result.groups).toEqual([])
  expect(result.matched).toBe(0)
  expect(result.unavailable).toContainEqual(
    expect.objectContaining({
      key: 'rate',
      reason: expect.stringContaining('播放器'),
    }),
  )
  expect(result.suggestions).toEqual([])
  expect(
    getCommandPalette(page, '播放倍速', {}, [], ['rate']).unavailable,
  ).toEqual([])
})

test('suggests available commands and browses past the default limit without duplicates', () => {
  const result = getCommandPalette(profile, '下载记录x')

  expect(result.suggestions[0]).toBe('查看下载记录')
  const all = getCommandPalette(
    profile,
    '',
    {},
    ['bookmarks'],
    ['help'],
    ['bookmarks'],
    true,
  )
  const ids = all.groups.flatMap(group => group.items.map(item => item.id))

  expect(ids.length).toBeGreaterThan(12)
  expect(new Set(ids).size).toBe(all.total)
  expect(ids).toHaveLength(all.total)
  expect(ids).not.toContain('help')
})

test('shares pins, counts and a single shortcut across toggle directions while preserving two bindings', () => {
  const context = { ...page, cleanup: { enabled: false, toggle: vi.fn() } }

  expect(getCommandIds(['resumeCleanup', 'pauseCleanup'])).toEqual([
    'pauseCleanup',
  ])
  expect(
    getCommandPalette(context, '', {}, ['pauseCleanup']).groups[0]?.items[0]
      ?.id,
  ).toBe('resumeCleanup')
  expect(
    getCommandCounts({
      pauseCleanup: 1,
      resumeCleanup: 2,
      'profile:resumeCleanup': 2,
    }),
  ).toEqual({ pauseCleanup: 3, 'profile:pauseCleanup': 2 })
  const single = { resumeCleanup: 'Alt+Shift+H' }

  expect(getCommandBindings(single, 'Alt+K')).toEqual({
    pauseCleanup: single.resumeCleanup,
  })
  expect(findBoundCommand(context, 'pauseCleanup')?.id).toBe('resumeCleanup')
  const dual = { ...single, pauseCleanup: 'Alt+Shift+J' }

  expect(getCommandBindings(dual, 'Alt+K')).toEqual(dual)
  expect(findBoundCommand(context, 'pauseCleanup', dual)).toBeUndefined()
  expect(findBoundCommand(context, 'resumeCleanup', dual)?.id).toBe(
    'resumeCleanup',
  )
})

test('corrects one typo in English or pinyin and explains the spelling', () => {
  for (const [query, hint] of [
    ['downlaod', 'download'],
    ['downlod', 'download'],
    ['downloxd', 'download'],
    ['downlooad', 'download'],
    ['xiazaiijlu', 'xiazaijilu'],
  ] as const) {
    const items = getCommandGroups(profile, query).flatMap(group => group.items)

    expect(items.find(item => item.id === 'downloads')?.hint).toBe(hint)
  }

  expect(getCommandGroups(profile, 'dxwnlxad')).toEqual([])
  expect(getCommandGroups(profile, '@exampel')).toEqual([])
  expect(getCommandGroups(profile, 'rejian')[0]?.items[0]?.hint).toBe(
    '热键 · rejian',
  )
  expect(getCommandGroups(profile, 'handle')[0]?.items[0]?.hint).toBe('handle')
})

test('filters available and unavailable results by category without consuming handles', () => {
  const author = getCommandPalette(profile, '@作者 复制')
  const items = author.groups.flatMap(group => group.items)

  expect(items.map(item => item.id).sort()).toEqual([
    'authorHandle',
    'authorProfile',
  ])
  expect(author.matched).toBe(2)
  expect(getCommandPalette(profile, '@example').category).toBeUndefined()
  expect(
    getCommandPalette(profile, '>设置 rejian').groups[0]?.items[0]?.id,
  ).toBe('shortcuts')
  const media = getCommandPalette(page, '#媒体', {}, ['bookmarks'], ['rate'])

  expect(
    media.groups.flatMap(group => group.items.map(item => item.id)),
  ).toEqual(['downloads'])
  expect(media.unavailable.some(item => item.key === 'rate')).toBe(false)
  expect(
    media.unavailable.every(
      item => getCommandCategory(item.key) === 'commandPalette.categoryMedia',
    ),
  ).toBe(true)
  expect(getCommandPalette(page, '#媒体 qwerty404').suggestions).toEqual([
    '查看下载记录',
  ])
})

test('allows continuous execution only for actions that keep the current target', () => {
  for (const id of [
    'authorHandle',
    'clean',
    'text',
    'read',
    'unread',
    'resumeCleanup',
    'pauseHistory',
    'hideAds',
  ]) {
    expect(canKeepOpen(id)).toBe(true)
  }

  for (const id of [
    'openPost',
    'settings',
    'download',
    'reply',
    'authorDownloads',
    'unknown',
  ]) {
    expect(canKeepOpen(id)).toBe(false)
  }
})

test('validates local aliases and collapses toggle directions and equivalent spellings', () => {
  expect(parseAliases(' 取用户名，取 用户名、Handle, ＨＡＮＤＬＥ')).toEqual([
    '取用户名',
    'Handle',
  ])
  expect(parseAliases(' , ')).toEqual([])
  expect(parseAliases('a,b,c,d,e,f')).toBeUndefined()
  expect(parseAliases('a'.repeat(33))).toBeUndefined()
  expect(parseAliases('#媒体 下载')).toBeUndefined()
  expect(
    getCommandAliases({
      resumeCleanup: ['切换精简'],
      bookmarks: [3],
      unknown: ['bad'],
    }),
  ).toEqual({ pauseCleanup: ['切换精简'] })
})

test('matches aliases in current categories and unavailable results while honoring visibility', () => {
  const aliases = {
    authorHandle: ['取用户名'],
    pauseCleanup: ['切换精简'],
    'settings-support': ['请喝咖啡'],
  }
  const search = (query: string, hidden: string[] = []) =>
    getCommandPalette(profile, query, {}, [], hidden, [], false, aliases)

  expect(search('@作者 取用户名').groups[0]?.items[0]).toMatchObject({
    id: 'authorHandle',
    hint: '取用户名',
  })
  expect(search('#媒体 取用户名').groups).toEqual([])
  expect(search('取用户名', ['authorHandle']).groups).toEqual([])
  expect(search('切换精简').unavailable[0]?.key).toBe('pauseCleanup')
  expect(search('切换精简', ['resumeCleanup']).unavailable).toEqual([])
  expect(search('请喝咖啡').groups[0]?.items[0]?.id).toBe('settings-support')
  const paused = { ...profile, cleanup: { enabled: false, toggle: vi.fn() } }

  expect(
    getCommandPalette(paused, '切换精简', {}, [], [], [], false, aliases)
      .groups[0]?.items[0]?.id,
  ).toBe('resumeCleanup')
})

test('rejects stale viewer and author actions without invalidating unrelated commands', () => {
  const previous = { ...profile, bookmarkViewer: '1' }
  const current = { ...profile, bookmarkViewer: '2' }

  expect(hasCommandTargetChanged('authorBookmarks', previous, current)).toBe(
    true,
  )
  expect(hasCommandTargetChanged('settings', previous, current)).toBe(false)
  expect(
    hasCommandTargetChanged('history', previous, {
      ...current,
      historyViewer: '2',
    }),
  ).toBe(true)
})
