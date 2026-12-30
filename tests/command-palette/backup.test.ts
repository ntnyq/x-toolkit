import { afterEach, expect, test, vi } from 'vitest'
import { updateCommand } from '~/entrypoints/background/commandPreferences'
import {
  encodeBackup,
  parseBackup,
  previewBackup,
  readConfig,
  restoreBackup,
} from '~/features/command-palette/utils/backup'

const { local } = vi.hoisted(() => ({
  local: { get: vi.fn(), set: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { storage: { local } },
}))
vi.mock('#i18n', async () => import('~/locales/index'))
vi.mock('~/utils/language', () => ({
  activeLocale: { value: 'zh-CN' },
}))

function setup() {
  const state: Record<string, unknown> = {
    commandBindings: { downloads: 'Alt+J' },
    pinnedCommands: ['bookmarks', 'downloads'],
    commandPinHistory: ['downloads', 'bookmarks'],
    hiddenCommands: ['help'],
    commandAliases: { downloads: ['我的下载'] },
    commandCounts: { downloads: 12 },
    commandFrequency: true,
    commandRecentEnabled: true,
    recentCommands: ['settings'],
    unrelated: 'private',
  }
  let pending = Promise.resolve<unknown>(true)

  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, run: () => Promise<unknown>) {
        expect(name).toBe('x-toolkit:command-preferences')
        pending = pending.then(run)

        return pending
      },
    },
  })
  local.get.mockImplementation(async () => structuredClone(state))
  local.set.mockImplementation(async patch => Object.assign(state, patch))

  return state
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

test('round trips only portable settings and rejects unrelated fields or inconsistent pins', async () => {
  setup()
  const current = await readConfig()
  const file = JSON.parse(encodeBackup(current))

  expect(parseBackup(file)).toEqual(current)
  expect(file.config.commandCounts).toBeUndefined()
  expect(file.config.recentCommands).toBeUndefined()
  expect(file.config.unrelated).toBeUndefined()
  expect(parseBackup({ ...file, version: 2 })).toBeUndefined()

  for (const patch of [
    { commandCounts: {} },
    { commandPinHistory: [] },
    { hiddenCommands: ['bad'] },
    { pinnedCommands: ['downloads', 'downloads'] },
    { commandAliases: { downloads: ['#bad'] } },
    { commandBindings: { unknown: 'Alt+Q' } },
  ]) {
    expect(
      parseBackup({ ...file, config: { ...current, ...patch } }),
    ).toBeUndefined()
  }
})

test('blocks duplicate, reserved and stale bindings and preserves local history on restore', async () => {
  const state = setup()
  const current = await readConfig()

  for (const key of ['Alt+K', 'Alt+O', 'Alt+J']) {
    const preview = previewBackup(current, {
      ...current,
      commandBindings: { ...current.commandBindings, bookmarks: key },
    })

    expect(preview.conflicts.length).toBeGreaterThan(0)
    expect(await restoreBackup(preview)).toBe(false)
  }

  const preview = previewBackup(current, {
    ...current,
    commandBindings: { bookmarks: 'Alt+J' },
  })

  expect(preview.moved).toHaveLength(1)
  expect(preview.changes).toHaveLength(2)
  state['hiddenCommands'] = []
  expect(await restoreBackup(preview)).toBe(false)
  expect(local.set).not.toHaveBeenCalled()
  expect(
    await restoreBackup(previewBackup(await readConfig(), preview.next)),
  ).toBe(true)
  expect(state['commandCounts']).toEqual({ downloads: 12 })
  expect(state['recentCommands']).toEqual(['settings'])
  expect(state['commandBindings']).toEqual({ bookmarks: 'Alt+J' })
})

test('merges concurrent usage and pin writes and rejects a stale same-row shortcut edit', async () => {
  const state = setup()

  await Promise.all([
    ...Array.from({ length: 12 }, () =>
      updateCommand({ action: 'record', id: 'downloads', scope: 'profile' }),
    ),
    updateCommand({ action: 'pin', id: 'clean', value: true }),
    updateCommand({ action: 'pin', id: 'help', value: true }),
  ])
  expect(state['commandCounts']).toEqual({
    downloads: 24,
    'profile:downloads': 12,
  })
  expect(state['recentCommands']).toEqual(['downloads', 'settings'])
  expect(state['pinnedCommands']).toEqual([
    'help',
    'clean',
    'bookmarks',
    'downloads',
  ])
  expect(state['commandPinHistory']).toEqual([
    'help',
    'clean',
    'downloads',
    'bookmarks',
  ])
  expect(
    await Promise.all(
      ['Alt+M', 'Alt+P'].map(value =>
        updateCommand({
          action: 'bind',
          id: 'downloads',
          previous: 'Alt+J',
          value,
        }),
      ),
    ),
  ).toEqual([true, false])
  expect(state['commandBindings']).toEqual({ downloads: 'Alt+M' })
})
