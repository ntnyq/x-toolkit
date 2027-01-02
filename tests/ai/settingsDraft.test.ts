import { expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { useAiSettingsDraft } from '~/features/ai/composables/useAiSettingsDraft'
import { createProvider, createSettings } from '~/features/ai/utils/model'

const { local, session, request, set, removeSession, removeLocal } = vi.hoisted(
  () => ({
    request: vi.fn(),
    removeSession: vi.fn(),
    removeLocal: vi.fn(),
    set: vi.fn(),
    local: vi.fn(),
    session: vi.fn(),
  }),
)

vi.mock('#imports', () => ({
  browser: {
    permissions: { request },
    storage: {
      local: { get: local, set, remove: removeLocal },
      session: { get: session, set: vi.fn(), remove: removeSession },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}))
vi.mock('#i18n', () => ({
  i18n: { t: (key: string) => key },
}))
vi.mock('~/utils/language', () => ({
  activeLocale: { value: 'en' },
}))
vi.mock('~/features/ai/client', () => ({
  label: (key: string) => key,
  runRequest: vi.fn(),
}))

test.each(['local', 'session'])(
  'recovers from %s read failures without exposing a partial draft',
  async area => {
    const provider = { ...createProvider(), storage: 'session' }

    local.mockResolvedValue({
      aiSettings: { ...createSettings(), providers: [provider] },
    })
    session.mockResolvedValue({
      [`aiSecret:${provider.id}`]: {
        key: 'original',
        url: provider.url,
        params: '',
        headers: '',
      },
    })
    const scope = effectScope()
    const draft = scope.run(useAiSettingsDraft)!

    try {
      await draft.reload()
      expect(draft.secrets[provider.id]?.key).toBe('original')
      const read = area === 'local' ? local : session

      read.mockRejectedValueOnce(new Error('offline'))
      await draft.reload()
      expect(draft.loadState.value).toBe('error')
      expect(draft.secrets[provider.id]?.key).toBe('original')
      expect(await draft.save()).toBe(false)
      await draft.reload()
      expect(draft.isReady.value).toBe(true)
    } finally {
      scope.stop()
    }
  },
)

test('saving blocks concurrent reloads and never reports a superseded draft as saved', async () => {
  const scope = effectScope()
  const draft = scope.run(useAiSettingsDraft)!
  const permission = Promise.withResolvers<boolean>()

  request.mockReturnValueOnce(permission.promise).mockResolvedValue(true)
  local.mockResolvedValue({ aiSettings: createSettings() })
  session.mockResolvedValue({})

  try {
    await draft.reload()
    draft.addProvider()
    const provider = draft.settings.value.providers[0]!
    const saving = draft.save()

    expect(draft.isSaving.value).toBe(true)
    await draft.reload()
    expect(draft.settings.value.providers[0]).toBe(provider)
    expect(await draft.save()).toBe(false)
    provider.name = 'changed'
    permission.resolve(true)
    expect(await saving).toBe(false)
    expect(set).not.toHaveBeenCalled()
    expect(draft.status.value).toBe('settingsChanged')
    expect(draft.isSaving.value).toBe(false)
    expect(await draft.save()).toBe(true)
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        aiSettings: expect.objectContaining({
          providers: [expect.objectContaining({ name: 'changed' })],
        }),
      }),
    )
  } finally {
    scope.stop()
  }
})

test('protocol changes and removals invalidate completed discovery results', async () => {
  const scope = effectScope()
  const draft = scope.run(useAiSettingsDraft)!

  try {
    draft.addProvider()
    const provider = draft.settings.value.providers[0]!

    draft.modelsByProviderId[provider.id] = ['stale']
    provider.protocol = 'Gemini'
    expect(draft.modelsByProviderId[provider.id]).toBeUndefined()
    draft.modelsByProviderId[provider.id] = ['stale']
    draft.settings.value.providers.pop()
    expect(draft.modelsByProviderId[provider.id]).toBeUndefined()
  } finally {
    scope.stop()
  }
})

test('drops removed credentials from the draft and does not retry a successful cleanup', async () => {
  const scope = effectScope()
  const draft = scope.run(useAiSettingsDraft)!
  const provider = createProvider()
  const store: Record<string, unknown> = {
    aiSettings: { ...createSettings(), providers: [provider] },
  }

  removeLocal.mockImplementation(async (keys: string[]) => {
    for (const key of keys) {
      delete store[key]
    }
  })
  local.mockImplementation(async () => structuredClone(store))
  set.mockImplementation(async changes => Object.assign(store, changes))
  session.mockResolvedValue({
    [`aiSecret:${provider.id}`]: {
      key: 'sample',
      url: provider.url,
      params: '',
      headers: '',
    },
  })
  removeSession.mockReset().mockResolvedValue(undefined)

  try {
    await draft.reload()
    draft.revealed[provider.id] = true
    draft.modelsByProviderId[provider.id] = ['sample']
    draft.removeProvider(draft.settings.value.providers[0]!)
    expect(draft.secrets[provider.id]).toBeUndefined()
    expect(draft.revealed[provider.id]).toBeUndefined()
    expect(draft.modelsByProviderId[provider.id]).toBeUndefined()
    expect(await draft.save()).toBe(true)
    expect(store['aiPendingSessionCleanup']).toBeUndefined()
    expect(await draft.save()).toBe(true)
    expect(removeSession).toHaveBeenCalledTimes(1)
  } finally {
    scope.stop()
  }
})
test('cleanup warning remains visible after a successful connection test', async () => {
  const scope = effectScope()
  const draft = scope.run(useAiSettingsDraft)!
  const provider = createProvider()
  const settings = { ...createSettings(), providers: [provider] }

  const stored: Record<string, unknown> = {
    aiSettings: settings,
    aiPendingSessionCleanup: ['removed'],
  }

  removeLocal.mockImplementation(async (keys: string[]) => {
    for (const key of keys) {
      delete stored[key]
    }
  })
  local.mockImplementation(async () => structuredClone(stored))
  session.mockResolvedValue({})
  set.mockImplementation(async changes => Object.assign(stored, changes))
  request.mockResolvedValue(true)
  removeSession.mockRejectedValue(new Error('offline'))

  try {
    await draft.reload()
    expect(draft.hasPendingSessionCleanup.value).toBe(true)
    await draft.testProvider(
      draft.settings.value.providers[0]!,
      undefined,
      true,
    )
    expect(draft.status.value).toBe('connected')
    expect(draft.hasPendingSessionCleanup.value).toBe(true)
    removeSession.mockResolvedValue(undefined)
    expect(await draft.save()).toBe(true)
    expect(draft.hasPendingSessionCleanup.value).toBe(false)
  } finally {
    scope.stop()
  }
})
