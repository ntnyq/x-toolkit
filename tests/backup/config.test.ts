import { deleteDB, openDB } from 'idb'
import { afterEach, expect, test, vi } from 'vitest'
import {
  createConfig,
  mergeConfig,
  parseConfig,
  selectConfig,
} from '~/features/backup/utils/config'
import {
  createRecoveryKey,
  decryptConfig,
  encryptConfig,
} from '~/features/backup/utils/encryption'
import { connectGithub } from '~/features/backup/utils/github'
import {
  commitReview,
  inspectRemote,
  readLocal,
} from '~/features/backup/utils/sync'
import {
  applyAllowlists,
  readAllowlistState,
  readSnapshots,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import 'fake-indexeddb/auto'

const storage = vi.hoisted(() => new Map<string, unknown>())

vi.mock('#imports', () => ({
  browser: {
    storage: {
      local: {
        get(keys: string | string[]) {
          return Object.fromEntries(
            [keys]
              .flat()
              .filter(key => storage.has(key))
              .map(key => [key, storage.get(key)]),
          )
        },
        set(patch: Record<string, unknown>) {
          return Object.entries(patch).forEach(([key, value]) =>
            storage.set(key, value),
          )
        },
      },
    },
  },
}))

afterEach(async () => {
  vi.unstubAllGlobals()
  storage.clear()
  await deleteDB('xtk-following')
})

test('strict snapshots exclude secrets, unknown keys, invalid values and duplicate IDs', async () => {
  storage.set('ai', 'secret')
  storage.set('quality', 'highest')
  expect((await readLocal()).preferences).toEqual({ quality: 'highest' })

  for (const patch of [
    { version: 2 },
    { token: 'x' },
    { preferences: { saveAs: true } },
    { preferences: { 'player.defaultRate': 15 } },
    { accounts: { '1': ['2', '2'] } },
    { accounts: { '1': [2] } },
    { accounts: { name: [] } },
    { accounts: JSON.parse('{"__proto__":[]}') },
  ]) {
    expect(() => parseConfig({ ...createConfig(), ...patch })).toThrow()
  }
})

test('v3 migration, unmatched imports, scans, stale changes and account cleanup preserve isolation', async () => {
  const db = await openDB('xtk-following', 3, {
    upgrade(db) {
      db.createObjectStore('accounts', { keyPath: 'viewerId' })
      db.createObjectStore('batches')
      db.createObjectStore('syncJobs')
      db.createObjectStore('syncPages', { autoIncrement: true })
    },
  })

  await db.put('accounts', {
    viewerId: '1',
    handle: 'owner',
    at: 1,
    members: [],
    allowed: [{ id: '2', handle: 'old' }],
  })
  db.close()
  expect((await readAllowlistState()).accounts).toEqual({ 1: ['2'] })
  await applyAllowlists({}, { 3: ['4', '5'] })
  expect(await readSnapshots()).toHaveLength(1)
  await updateSnapshot('3', {
    viewerId: '3',
    handle: 'new',
    at: 2,
    members: [],
  })
  expect((await readSnapshots())[0]?.allowed).toEqual([
    { id: '4', handle: '' },
    { id: '5', handle: '' },
  ])
  await expect(
    applyAllowlists({ 1: ['2'], 3: [] }, { 1: [], 3: [] }),
  ).rejects.toThrow('stale')
  await updateSnapshot('3', null)
  expect((await readAllowlistState()).accounts).toEqual({ 1: ['2'] })
})

test('first merge combines lists and later merges distinguish removals and conflicts', () => {
  const a = parseConfig({
    ...createConfig(),
    preferences: { theme: 'blue' },
    accounts: { 1: ['2', '3'] },
  })
  const b = parseConfig({
    ...createConfig(),
    preferences: { theme: 'green' },
    accounts: { 1: ['4'] },
  })

  expect(mergeConfig(a, b, undefined, {}).next.accounts).toEqual({
    1: ['2', '3', '4'],
  })
  const base = parseConfig({
    ...createConfig(),
    preferences: { theme: 'grok' },
    accounts: { 1: ['2'] },
  })
  const result = mergeConfig(a, b, base, { theme: 'remote' })

  expect(result.conflicts).toEqual(['theme'])
  expect(result.next).toEqual({ ...b, accounts: { 1: ['3', '4'] } })
})

test('authenticate recovery key and space before restoring', async () => {
  const secret = createRecoveryKey()
  const content = await encryptConfig(
    createConfig(),
    crypto.randomUUID(),
    secret,
  )

  await expect(decryptConfig(content, createRecoveryKey())).rejects.toThrow()
  await expect(
    decryptConfig(
      JSON.stringify({ ...JSON.parse(content), space: crypto.randomUUID() }),
      secret,
    ),
  ).rejects.toThrow()
})

test('conditional sync preserves unselected data, rejects stale previews and skips unchanged uploads', async () => {
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, fn: () => Promise<void>) => fn() },
  })
  const secret = createRecoveryKey()
  const config = parseConfig({
    ...createConfig(),
    preferences: { language: 'ja' },
    accounts: { 1: ['2'] },
  })
  let file = {
    content: await encryptConfig(config, crypto.randomUUID(), secret),
    revision: 'old',
  }
  const provider = {
    identity: 'repo',
    read: vi.fn(async () => file),
    write: vi.fn(async (content: string) => {
      file = { content, revision: 'new' }
    }),
  }

  storage.set('theme', 'blue')
  const local = await readLocal()
  const remote = await inspectRemote(provider, 'sync', secret)
  const selected = selectConfig(local, ['theme'])

  await commitReview({ local, incoming: config, remote }, ['theme'], selected)
  expect(provider.write).toHaveBeenCalledWith(expect.any(String), 'old')
  expect((await decryptConfig(file.content, secret)).config).toEqual({
    ...config,
    preferences: { language: 'ja', theme: 'blue' },
  })
  expect(JSON.stringify(storage.get('sync'))).not.toContain(secret)
  const again = await inspectRemote(provider, 'sync', secret)

  await commitReview(
    { local, incoming: again.config, remote: again },
    ['theme'],
    selected,
  )
  expect(provider.write).toHaveBeenCalledTimes(1)
  file.revision = 'other'
  await expect(
    commitReview(
      { local, incoming: again.config, remote: again },
      ['theme'],
      selected,
    ),
  ).rejects.toThrow('stale')
  storage.set('theme', 'red')
  await expect(
    commitReview({ local, incoming: config }, ['theme'], selected),
  ).rejects.toThrow('stale')
})

test('GitHub refuses public repositories, deleted files and visibility changes before PUT', async () => {
  const repo = {
    id: 1,
    private: true,
    visibility: 'private',
    default_branch: 'main',
  }
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...repo, private: false }))
    .mockResolvedValueOnce(Response.json(repo))
    .mockResolvedValueOnce(Response.json(repo))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json([{}]))
    .mockResolvedValueOnce(Response.json({ ...repo, visibility: 'public' }))

  vi.stubGlobal('fetch', request)
  await expect(connectGithub('owner/repo', 'token')).rejects.toThrow()
  const adapter = await connectGithub('owner/repo', 'token')

  await expect(adapter.read()).rejects.toThrow('missing')
  await expect(adapter.write('content', 'old')).rejects.toThrow()
  expect(
    request.mock.calls.every(
      ([, init]) =>
        init.method === 'GET'
        && init.redirect === 'error'
        && init.credentials === 'omit',
    ),
  ).toBe(true)
})

test('GitHub creates only after an empty history and updates the fixed file with the reviewed SHA', async () => {
  const repo = {
    id: 9,
    private: true,
    visibility: 'private',
    default_branch: 'team/config',
  }
  const file = {
    type: 'file',
    path: 'x-toolkit/v1/config.json',
    size: 3,
    encoding: 'base64',
    content: btoa('abc'),
    sha: 'a'.repeat(40),
  }
  let exists = false
  const writes: Record<string, unknown>[] = []
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith('https://api.github.com/repos/owner/repo')).toBe(true)

    if (init.method === 'PUT') {
      writes.push(JSON.parse(String(init.body)))
      exists = true

      return Response.json({})
    }

    if (url.includes('/commits?')) {
      return Response.json([])
    }

    if (url.includes('/contents/')) {
      return exists ? Response.json(file) : new Response(null, { status: 404 })
    }

    return Response.json(repo)
  })

  vi.stubGlobal('fetch', request)
  const provider = await connectGithub('owner/repo', 'credential')

  expect(await provider.read()).toBeUndefined()
  await provider.write('abc')
  const current = await provider.read()

  expect(current?.content).toBe('abc')
  await provider.write('def', current?.revision)
  expect(writes[0]).not.toHaveProperty('sha')
  expect(writes[1]).toMatchObject({
    sha: file.sha,
    content: btoa('def'),
    branch: repo.default_branch,
  })
})
