import * as v from 'valibot'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  DefaultsSchema,
  PostBarUpdateSchema,
  saveDefaults,
  updatePostBar,
} from '~/entrypoints/background/preferences'
import { createProvider, createSettings } from '~/features/ai/utils/model'
import {
  readAiSnapshot,
  readProviderCredentials,
  saveAiSettings,
} from '~/features/ai/utils/storage'
import { normalizePostBarPreferences } from '~/schemas/preference/postBar'

const { local, session } = vi.hoisted(() => {
  function area() {
    const values: Record<string, unknown> = {}

    return {
      values,
      async get(keys: string | string[]) {
        return structuredClone(
          Object.fromEntries(
            [keys]
              .flat()
              .filter(key => key in values)
              .map(key => [key, values[key]]),
          ),
        )
      },
      set: vi.fn(async (changes: Record<string, unknown>) => {
        Object.assign(values, structuredClone(changes))
      }),
      remove: vi.fn(async (keys: string[]) => {
        for (const key of keys) {
          delete values[key]
        }
      }),
    }
  }

  return {
    local: area(),
    session: area(),
  }
})

vi.mock('#imports', () => ({
  browser: { storage: { local, session } },
}))
const provider = { ...createProvider(), storage: 'local' }
const settings = { ...createSettings(), enabled: true, providers: [provider] }
const key = `aiSecret:${provider.id}`
const secret = { key: 'sample', url: provider.url, headers: '', params: '' }
const secrets = { [provider.id]: secret }
const migrated = {
  ...settings,
  providers: [{ ...provider, storage: 'session' }],
}

beforeEach(() => {
  for (const area of [local, session]) {
    for (const name of Object.keys(area.values)) {
      delete area.values[name]
    }
  }

  local.values[key] = secret
  local.values['aiSettings'] = settings
})

test('a stale editor cannot restore a deleted provider or its credentials', async () => {
  const [result, stale] = await Promise.all([
    saveAiSettings(createSettings(), secrets, ''),
    saveAiSettings(settings, secrets, ''),
  ])

  expect(result?.revision).toBeTruthy()
  expect(stale).toBeUndefined()
  expect(local.values[key]).toBeUndefined()
  expect(local.values['aiSettings']).toEqual(createSettings())
})

test('unmodified credentials are not included in preference writes', async () => {
  await saveAiSettings(settings, secrets, '')
  expect(local.set.mock.lastCall![0]).not.toHaveProperty(key)
})

test('session quota errors leave the original key and selector intact', async () => {
  session.set.mockRejectedValueOnce(new Error('quota'))
  await expect(saveAiSettings(migrated, secrets, '')).rejects.toThrow('quota')
  expect(local.values).toEqual({ [key]: secret, aiSettings: settings })
})

test('a failed settings commit rolls back session staging, then retry migrates both ways', async () => {
  local.set.mockRejectedValueOnce(new Error('write'))
  await expect(saveAiSettings(migrated, secrets, '')).rejects.toThrow('write')
  expect(session.values).toEqual({})
  expect(local.values[key]).toEqual(secret)
  const result = await saveAiSettings(migrated, secrets, '')

  expect(session.values[key]).toEqual(secret)
  expect(local.values[key]).toBeUndefined()
  await saveAiSettings(settings, secrets, result!.revision)
  expect(session.values[key]).toBeUndefined()
  expect(local.values[key]).toEqual(secret)
})

test('a committed migration returns the new revision and retries failed session cleanup on save', async () => {
  const initial = await saveAiSettings(migrated, secrets, '')

  session.remove.mockRejectedValueOnce(new Error('interrupted'))
  const result = await saveAiSettings(settings, secrets, initial!.revision)

  expect(result).toEqual({
    revision: local.values['aiRevision'],
    hasPendingSessionCleanup: true,
  })
  expect(result!.revision).not.toBe(initial!.revision)
  expect(local.values['aiSettings']).toEqual(settings)
  expect(local.values[key]).toEqual(secret)
  expect(session.values[key]).toEqual(secret)
  expect(
    await saveAiSettings(migrated, secrets, initial!.revision),
  ).toBeUndefined()

  const retry = await saveAiSettings(settings, secrets, result!.revision)

  expect(retry?.hasPendingSessionCleanup).toBe(false)
  expect(session.values[key]).toBeUndefined()
  expect(local.values[key]).toEqual(secret)
})

test('composer preferences share the options revision and cannot replace provider settings', async () => {
  const edit = {
    type: 'save-ai-defaults',
    account: 'alice',
    revision: '',
    preferences: { ...settings.defaults, language: 'ja' },
  }

  expect(v.is(DefaultsSchema, { ...edit, providers: [] })).toBe(false)
  const parsed = v.parse(DefaultsSchema, edit)

  expect(await saveDefaults(parsed)).toBe(true)
  expect(await saveAiSettings(settings, secrets, '')).toBeUndefined()
  expect(await saveDefaults(parsed)).toBe(false)
  expect(local.values['aiSettings']).toMatchObject({
    providers: [provider],
    defaults: { language: 'ja' },
  })
})

test('concurrent layout edits merge and relative moves use the latest order', async () => {
  const update = (edit: object) =>
    updatePostBar(
      v.parse(PostBarUpdateSchema, { type: 'update-post-bar', ...edit }),
    )

  await Promise.all([
    update({ changes: { reader: 'menu' } }),
    update({ changes: { compact: false } }),
    update({ move: 'reader', offset: 1, standalone: true }),
    update({ move: 'reader', offset: 1, standalone: true }),
  ])
  const layout = normalizePostBarPreferences(local.values['postBar'])

  expect(layout).toMatchObject({ reader: 'menu', compact: false })
  expect(layout.order.slice(0, 4)).toEqual([
    'download',
    'shareCard',
    'copyLink',
    'reader',
  ])

  for (const changes of [
    { reader: 'other' },
    { order: 'bad' },
    { compact: true, reader: true },
    { unknown: true },
  ]) {
    expect(
      v.is(PostBarUpdateSchema, { type: 'update-post-bar', changes }),
    ).toBe(false)
  }
})

test('interrupted cleanup leaves no persistent secret after switching to session storage', async () => {
  local.remove.mockRejectedValueOnce(new Error('interrupted'))
  expect(await saveAiSettings(migrated, secrets, '')).toBeTruthy()
  expect(local.values[key]).toBeNull()
  expect(session.values[key]).toEqual(secret)
})

test('a failed local commit restores previous session values across providers', async () => {
  const second = createProvider()
  const other = `aiSecret:${second.id}`

  session.values[other] = secret
  local.set.mockRejectedValueOnce(new Error('write'))
  await expect(
    saveAiSettings(
      { ...migrated, providers: [...migrated.providers, second] },
      { ...secrets, [second.id]: { ...secret, key: 'changed' } },
      '',
    ),
  ).rejects.toThrow('write')
  expect(session.values).toEqual({ [other]: secret })
  expect(local.values[key]).toEqual(secret)
})

test('loads credentials once per selected area and ignores stale copies in the other area', async () => {
  const temporary = { ...createProvider(), storage: 'session' }
  const missing = { ...createProvider(), storage: 'none' }
  const temporaryKey = `aiSecret:${temporary.id}`

  local.values[temporaryKey] = secret
  session.values[temporaryKey] = { ...secret, key: 'temporary' }
  const readLocal = vi.spyOn(local, 'get')
  const readSession = vi.spyOn(session, 'get')
  const credentials = await readProviderCredentials([
    provider,
    temporary,
    missing,
  ])

  expect(credentials[provider.id]).toEqual(secret)
  expect(credentials[temporary.id]?.key).toBe('temporary')
  expect(credentials[missing.id]).toEqual({
    url: missing.url,
    key: '',
    headers: '',
    params: '',
  })
  expect(readLocal).toHaveBeenCalledExactlyOnceWith([key])
  expect(readSession).toHaveBeenCalledExactlyOnceWith([
    temporaryKey,
    `aiSecret:${missing.id}`,
  ])
})

test('cleans removed providers from both stores even when absent from the reloaded draft', async () => {
  session.values[key] = secret
  local.values[`aiConsent:${provider.id}`] = true
  expect(await saveAiSettings(createSettings(), {}, '')).toBeTruthy()
  expect(session.values[key]).toBeUndefined()
  expect(local.values[key]).toBeUndefined()
  expect(local.values[`aiConsent:${provider.id}`]).toBeUndefined()
})

test.each(['load', 'save', 'repeated', 'multiple'])(
  'retries deleted provider cleanup across revisions (%s)',
  async mode => {
    const other = createProvider()
    const ids = mode === 'multiple' ? [provider.id, other.id] : [provider.id]

    local.values['aiSettings'] = {
      ...settings,
      providers: mode === 'multiple' ? [provider, other] : [provider],
    }

    for (const id of ids) {
      session.values[`aiSecret:${id}`] = secret
    }

    session.remove.mockRejectedValueOnce(new Error('temporary'))
    const first = await saveAiSettings(createSettings(), {}, '')

    expect(first?.hasPendingSessionCleanup).toBe(true)
    expect(local.values['aiPendingSessionCleanup']).toEqual(ids)
    expect(await saveAiSettings(settings, secrets, '')).toBeUndefined()

    let pending = false

    if (mode === 'repeated') {
      session.remove.mockRejectedValueOnce(new Error('offline'))
      pending = (await readAiSnapshot()).hasPendingSessionCleanup
    }

    expect(pending).toBe(mode === 'repeated')
    const result =
      mode === 'save'
        ? await saveAiSettings(createSettings(), {}, first!.revision)
        : await readAiSnapshot()

    expect(result?.hasPendingSessionCleanup).toBe(false)
    expect(session.values).toEqual({})
    expect(local.values['aiPendingSessionCleanup']).toBeUndefined()
  },
)
test('a pending deletion never removes a restored session provider', async () => {
  local.values['aiSettings'] = migrated
  local.values['aiPendingSessionCleanup'] = [provider.id]
  session.values[key] = secret
  expect((await readAiSnapshot()).credentials[provider.id]).toEqual(secret)
  expect(session.values[key]).toEqual(secret)
})
