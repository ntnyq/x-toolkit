import { deleteDB, openDB } from 'idb'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  registerBackupService,
  syncAutomatically,
} from '~/features/backup/background'
import {
  DEFAULT_TRIGGERS,
  detachViewer,
  notifyListChanges,
  readPlan,
  savePlan,
  STATUS_KEY,
} from '~/features/backup/utils/automation'
import {
  createConfig,
  mergeConfig,
  parseConfig,
} from '~/features/backup/utils/config'
import { getBinding } from '~/features/backup/utils/connection'
import {
  createRecoveryKey,
  decryptConfig,
  encryptConfig,
} from '~/features/backup/utils/encryption'
import { githubBinding } from '~/features/backup/utils/github'
import {
  applyAllowlists,
  readAllowlistState,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import 'fake-indexeddb/auto'
import type { Config } from '~/features/backup/utils/config'

const { storage, changed, alarm, startup, create, clear, permission } =
  vi.hoisted(() => ({
    storage: new Map<string, unknown>(),
    changed: vi.fn(),
    alarm: vi.fn(),
    startup: vi.fn(),
    create: vi.fn(),
    clear: vi.fn(),
    permission: vi.fn(),
  }))

vi.mock('#imports', () => ({
  browser: {
    storage: {
      onChanged: { addListener: changed },
      local: {
        get(keys: string | string[]) {
          return Object.fromEntries(
            [keys]
              .flat()
              .filter(key => storage.has(key))
              .map(key => [key, storage.get(key)]),
          )
        },
        set(values: Record<string, unknown>) {
          return Object.entries(values).forEach(([key, value]) =>
            storage.set(key, value),
          )
        },
      },
    },
    permissions: { contains: permission },
    alarms: { onAlarm: { addListener: alarm }, get: vi.fn(), clear, create },
    runtime: { onStartup: { addListener: startup } },
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  permission.mockResolvedValue(true)
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, fn: () => Promise<void>) => fn() },
  })
})
afterEach(async () => {
  storage.clear()
  await deleteDB('xtk-automation')
  await deleteDB('xtk-following')
})

async function setup(
  triggers = { startup: true, changes: true, periodic: true },
) {
  const repository = 'owner/repo'
  const secret = createRecoveryKey()
  const space = crypto.randomUUID()
  const path = 'x-toolkit/v1/config.json'
  const plan = await savePlan(undefined, {
    connection: { kind: 'github', repository, token: 'token-for-tests' },
    secret,
    selection: ['theme', 'language', '10'],
    triggers,
  })
  const base = parseConfig({
    ...createConfig(),
    preferences: { theme: 'blue' },
    accounts: { 10: ['20'] },
  })
  const content = await encryptConfig(base, space, secret)

  storage.set(githubBinding(repository), {
    identity: JSON.stringify(['github', 1, 'main', path]),
    base: content,
  })
  storage.set('theme', 'blue')
  await applyAllowlists({}, { 10: ['20'] }, { previous: {}, next: {} })
  let revision = 1
  let current = content
  const put = vi.fn(async (body: { sha: string; content: string }) => {
    expect(body.sha).toBe(String(revision).repeat(40))
    current = atob(body.content)
    revision++

    return Response.json({})
  })
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'PUT') {
      return put(JSON.parse(String(init.body)))
    }

    if (url.includes('/contents/')) {
      return Response.json({
        path,
        type: 'file',
        encoding: 'base64',
        content: btoa(current),
        size: current.length,
        sha: String(revision).repeat(40),
      })
    }

    return Response.json({
      id: 1,
      private: true,
      visibility: 'private',
      default_branch: 'main',
    })
  })

  vi.stubGlobal('fetch', request)

  return {
    plan: plan!,
    base,
    request,
    put,
    async replace(config: Config) {
      current = await encryptConfig(config, space, secret)
      revision++
    },
    async read() {
      return (await decryptConfig(current, secret)).config
    },
  }
}

test('no host requests or active timers by default, and revocation removes credentials', async () => {
  registerBackupService()
  const start = startup.mock.calls[0]![0]
  const change = changed.mock.calls[0]![0]
  const tick = alarm.mock.calls[0]![0]

  await start()
  await change({ theme: { newValue: 'blue' } }, 'local')
  await tick({ name: 'backup.github.periodic' })
  expect(create).not.toHaveBeenCalled()
  expect(permission).not.toHaveBeenCalled()
  const { plan, request } = await setup()

  expect(JSON.stringify([...storage.values()])).not.toContain('token-for-tests')
  await savePlan(plan.id)
  expect(await readPlan()).toBeUndefined()
  await expect(syncAutomatically(plan)).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
})

test('startup pulls, periodic reads and debounced selected changes skip echoes', async () => {
  const { base, request, replace, put, read } = await setup()

  registerBackupService()
  const start = startup.mock.calls[0]![0]
  const change = changed.mock.calls[0]![0]
  const tick = alarm.mock.calls[0]![0]

  await replace({ ...base, preferences: { theme: 'red' } })
  await start()
  expect(create).toHaveBeenCalledWith('backup.github.periodic', {
    periodInMinutes: 15,
  })
  expect(storage.get('theme')).toBe('red')
  request.mockClear()
  create.mockClear()
  await change({ saveAs: { newValue: true } }, 'local')
  expect(create).not.toHaveBeenCalled()
  await change({ theme: { newValue: 'red' } }, 'local')
  expect(create).toHaveBeenCalledWith('backup.github.changes', {
    delayInMinutes: 1,
  })
  await tick({ name: 'backup.github.changes' })
  expect(request).not.toHaveBeenCalled()
  storage.set('theme', 'green')
  await tick({ name: 'backup.github.changes' })
  expect((await read()).preferences.theme).toBe('green')
  await tick({ name: 'backup.github.periodic' })
  expect(put).toHaveBeenCalledTimes(1)
})

test('only enabled triggers run and clearing a viewer never broadcasts deletions', async () => {
  const { plan, request } = await setup({ ...DEFAULT_TRIGGERS, periodic: true })

  registerBackupService()
  await startup.mock.calls[0]![0]()
  await alarm.mock.calls[0]![0]({ name: 'backup.github.changes' })
  expect(request).not.toHaveBeenCalled()
  await detachViewer('10')
  expect((await readPlan())?.selection).toEqual(['theme', 'language'])
  await expect(savePlan(plan.id)).rejects.toThrow('stale')
  expect(request).not.toHaveBeenCalled()
})

test('a concurrent writer forces a re-read and merges disjoint changes against the new SHA', async () => {
  const { plan, base, put, replace, read } = await setup()

  storage.set('theme', 'green')
  put.mockImplementationOnce(async () => {
    await replace({
      ...base,
      preferences: { theme: 'blue', language: 'ja', quality: 'highest' },
    })

    return new Response(null, { status: 409 })
  })
  expect(await syncAutomatically(plan)).toBe('backup.done')
  expect(put).toHaveBeenCalledTimes(2)
  expect((await read()).preferences).toEqual({
    theme: 'green',
    language: 'ja',
    quality: 'highest',
  })
  expect(storage.get('language')).toBe('ja')
  expect(storage.has('quality')).toBe(false)
})

test('divergent preferences pause without writing either side, including later alarms', async () => {
  const { base, put, replace, request } = await setup()

  storage.set('theme', 'green')
  await replace({ ...base, preferences: { theme: 'red' } })
  registerBackupService()
  await startup.mock.calls[0]![0]()
  expect(storage.get(STATUS_KEY)).toBe('backup.conflict')
  expect(storage.get('theme')).toBe('green')
  expect(put).not.toHaveBeenCalled()
  request.mockClear()
  await alarm.mock.calls[0]![0]({ name: 'backup.github.periodic' })
  expect(request).not.toHaveBeenCalled()
})

test('propagate a removal, retain its operation, and never silently resurrect it from an old list', async () => {
  const { plan, base, read } = await setup()

  await applyAllowlists({ 10: ['20'] }, { 10: [] })
  await notifyListChanges(['10'])
  expect(storage.has('backup.membership')).toBe(true)
  expect(await syncAutomatically(plan)).toBe('backup.done')
  const remote = await read()

  expect(remote.accounts).toEqual({ 10: [] })
  expect(remote.edits?.['10']?.['20']).toBeTruthy()
  expect(mergeConfig(base, remote, base, {}).next.accounts).toEqual({ 10: [] })
  expect(mergeConfig(base, remote, createConfig(), {}).conflicts).toContain(
    '10/20',
  )
  expect(mergeConfig(base, remote, base, {}).conflicts).toEqual([])
})

test('explicit re-add versus concurrent removal requires a per-target decision in either direction', async () => {
  const { plan, base, put, replace } = await setup()

  await updateSnapshot('10', {
    viewerId: '10',
    handle: 'owner',
    at: 10,
    members: [{ id: '20', handle: 'target', status: 'outgoing' }],
  })
  await updateSnapshot('10', { id: '20', allow: false })
  await updateSnapshot('10', { id: '20', allow: true })
  const local = { ...base, ...(await readAllowlistState()) }
  const remote = {
    ...base,
    accounts: { 10: [] },
    edits: { 10: { 20: crypto.randomUUID() } },
  }

  await replace(remote)
  expect(await syncAutomatically(plan)).toBe('backup.conflict')
  expect(put).not.toHaveBeenCalled()
  expect((await readAllowlistState()).accounts).toEqual({ 10: ['20'] })
  expect(mergeConfig(remote, local, base, {}).conflicts).toEqual(['10/20'])
  expect(
    mergeConfig(local, remote, base, { '10/20': 'remote' }).next.accounts,
  ).toEqual({ 10: [] })
  expect(
    mergeConfig(local, remote, base, { '10/20': 'local' }).next.accounts,
  ).toEqual({ 10: ['20'] })
})

test('remote deletion and independent local additions converge without losing either operation', async () => {
  const { base, plan, replace, read } = await setup()

  await applyAllowlists({ 10: ['20'] }, { 10: ['20', '30'] })
  const deletion = crypto.randomUUID()

  await replace({
    ...base,
    accounts: { 10: [] },
    edits: { 10: { 20: deletion } },
  })
  expect(await syncAutomatically(plan)).toBe('backup.done')
  const merged = await read()

  expect(merged.accounts).toEqual({ 10: ['30'] })
  expect(merged.edits?.['10']?.['20']).toBe(deletion)
  const local = await readAllowlistState()

  expect(local.accounts).toEqual(merged.accounts)
  expect(local.edits).toEqual(merged.edits)
})

test('repeated SHA contention is bounded and never advances the common ancestor', async () => {
  const { plan, put } = await setup()
  const binding = githubBinding('owner/repo')
  const saved = storage.get(binding)

  storage.set('theme', 'green')
  put.mockImplementation(async () => new Response(null, { status: 409 }))
  expect(await syncAutomatically(plan)).toBe('backup.conflict')
  expect(put).toHaveBeenCalledTimes(3)
  expect(storage.get(binding)).toEqual(saved)
})

test('revoked host permissions and missing baselines block unattended writes', async () => {
  const { plan, put, request } = await setup()

  permission.mockResolvedValue(false)
  await expect(syncAutomatically(plan)).rejects.toThrow('permission')
  expect(request).not.toHaveBeenCalled()
  permission.mockResolvedValue(true)
  storage.delete(githubBinding('owner/repo'))
  await expect(syncAutomatically(plan)).rejects.toThrow('missing')
  expect(put).not.toHaveBeenCalled()
})

test('edits pending at restart recreate the change alarm without enabling startup sync', async () => {
  const { request } = await setup({ ...DEFAULT_TRIGGERS, changes: true })

  storage.set('theme', 'green')
  registerBackupService()
  await startup.mock.calls[0]![0]()
  expect(request).not.toHaveBeenCalled()
  expect(create).toHaveBeenCalledWith('backup.github.changes', {
    delayInMinutes: 1,
  })
  await alarm.mock.calls[0]![0]({ name: 'backup.github.changes' })
  expect(request).toHaveBeenCalled()
})

test('legacy GitHub plans retain their approval and are removed on switching to WebDAV', async () => {
  const previous = await setup()
  const db = await openDB('xtk-automation', 1)
  const { connection, ...common } = previous.plan

  await db.delete('plans', 'active')
  await db.put(
    'plans',
    { ...common, repository: 'owner/repo', token: 'token-for-tests' },
    'github',
  )
  expect(await readPlan()).toEqual(previous.plan)
  const replacement = await savePlan(previous.plan.id, {
    ...common,
    connection: {
      kind: 'webdav',
      address: 'https://dav.example.org/sync',
      username: 'alice',
      password: 'test-password',
    },
  })

  expect((await readPlan())?.connection.kind).toBe('webdav')
  expect(await db.get('plans', 'github')).toBeUndefined()
  expect(JSON.stringify([...storage.values()])).not.toContain('test-password')
  await savePlan(replacement!.id)
  expect(await db.count('plans')).toBe(0)
  db.close()
})

test('WebDAV automation retries 412 with the new ETag, merges encrypted updates and pauses on a concurrent re-add', async () => {
  const connection = {
    kind: 'webdav',
    address: 'https://dav.example.org/profile/',
    username: 'person',
    password: 'test-password',
  } as const
  const secret = createRecoveryKey()
  const space = crypto.randomUUID()
  const plan = await savePlan(undefined, {
    connection,
    secret,
    selection: ['theme', 'language', '10'],
    triggers: { ...DEFAULT_TRIGGERS, startup: true },
  })
  const key = await getBinding(connection)
  const base = parseConfig({
    ...createConfig(),
    preferences: { theme: 'blue' },
    accounts: { 10: ['20'] },
  })
  let content = await encryptConfig(base, space, secret)

  storage.set(key, { identity: key, base: content })
  storage.set('theme', 'green')
  await applyAllowlists({}, { 10: ['20'] }, { previous: {}, next: {} })
  let version = 1
  const writes: string[] = []
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://dav.example.org/profile/x-toolkit.config.json')

    if (init.method === 'PUT') {
      const tag = new Headers(init.headers).get('if-match')!

      writes.push(tag)
      version++

      if (writes.length === 1) {
        content = await encryptConfig(
          {
            ...base,
            preferences: { theme: 'blue', language: 'ja', quality: 'highest' },
          },
          space,
          secret,
        )

        return new Response(null, { status: 412 })
      }

      content = String(init.body)

      return new Response(null, { status: 204 })
    }

    return new Response(content, { headers: { ETag: `"${version}"` } })
  })

  vi.stubGlobal('fetch', request)
  registerBackupService()
  await startup.mock.calls[0]![0]()
  expect(permission).toHaveBeenCalledWith({
    origins: ['https://dav.example.org/*'],
  })
  expect(writes).toEqual(['"1"', '"2"'])
  expect(content).not.toContain(secret)
  expect(content).not.toContain('green')
  expect(storage.get('language')).toBe('ja')
  const remote = (await decryptConfig(content, secret)).config

  expect(remote.preferences).toEqual({
    theme: 'green',
    language: 'ja',
    quality: 'highest',
  })
  await applyAllowlists({ 10: ['20'] }, { 10: [] })
  version++
  content = await encryptConfig(
    { ...remote, edits: { 10: { 20: crypto.randomUUID() } } },
    space,
    secret,
  )
  expect(await syncAutomatically(plan!)).toBe('backup.conflict')
  expect(writes).toHaveLength(2)
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(syncAutomatically(plan!)).rejects.toThrow('missing')
  expect(writes).toHaveLength(2)
})
