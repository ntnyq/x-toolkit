import { expect, test, vi } from 'vitest'
import { effectScope, reactive, ref } from 'vue'
import { useProviderTest } from '~/features/ai/composables/useProviderTest'
import { AI_ACTIONS } from '~/features/ai/constants/messages'
import { createProvider } from '~/features/ai/utils/model'

const runRequest = vi.hoisted(() => vi.fn())

vi.mock('~/features/ai/client', () => ({
  runRequest,
  label: (key: string) => key,
}))

function setup() {
  runRequest.mockReset()
  const provider = reactive(createProvider())
  const scope = effectScope()
  const save = vi.fn(async () => true)
  const status = ref('')
  const getPrompt = vi.fn(() => 'sample')
  const state = scope.run(() =>
    useProviderTest({ status, save, getPrompt, getCount: () => 2 }),
  )!

  return {
    provider,
    scope,
    save,
    status,
    getPrompt,
    ...state,
  }
}

test('provider checks serialize saves and discard model lists received after disposal', async () => {
  const {
    provider,
    scope,
    save,
    status,
    getPrompt,
    modelsByProviderId,
    pending,
    testProvider,
  } = setup()
  const response = Promise.withResolvers<string[]>()

  runRequest.mockReturnValue(response.promise)
  const first = testProvider(provider)

  await testProvider(provider)
  expect(save).toHaveBeenCalledTimes(1)
  expect(getPrompt).not.toHaveBeenCalled()
  expect(runRequest).toHaveBeenCalledWith(
    expect.objectContaining({ action: AI_ACTIONS.models, prompt: '' }),
    pending.value?.signal,
  )
  scope.stop()
  expect(pending.value?.signal.aborted).toBe(true)
  response.resolve(['late'])
  await first
  expect(modelsByProviderId[provider.id]).toBeUndefined()
  expect(status.value).toBe('…')
  expect(pending.value).toBeUndefined()
})

test('provider samples require a successful save and use only the settings preview', async () => {
  const { provider, scope, save, status, testProvider } = setup()

  try {
    save.mockResolvedValueOnce(false)
    await testProvider(provider, 'example')
    expect(runRequest).not.toHaveBeenCalled()
    runRequest.mockResolvedValue([{ text: 'first' }, { text: 'second' }])
    await testProvider(provider, 'example')
    expect(runRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AI_ACTIONS.test,
        prompt: 'sample',
        count: 2,
      }),
      expect.any(AbortSignal),
    )
    expect(status.value).toBe('first\n\nsecond')
  } finally {
    scope.stop()
  }
})

test('aborts obsolete provider discovery even if the destination is restored', async () => {
  const { scope, provider, testProvider, modelsByProviderId, pending, status } =
    setup()
  const response = Promise.withResolvers<string[]>()

  runRequest.mockReturnValue(response.promise)
  const job = testProvider(provider)

  await Promise.resolve()
  const url = provider.url

  provider.url = 'https://example.org'
  provider.url = url
  expect(pending.value?.signal.aborted).toBe(true)
  response.resolve(['obsolete'])
  await job
  expect(modelsByProviderId[provider.id]).toBeUndefined()
  expect(status.value).toBe('')
  scope.stop()
})

test('removing a provider during authorization prevents the probe', async () => {
  const provider = createProvider()
  const isPresent = ref(true)
  const permission = Promise.withResolvers<boolean>()
  const scope = effectScope()
  const status = ref('')

  runRequest.mockReset()
  const state = scope.run(() =>
    useProviderTest({
      status,
      save: () => permission.promise,
      getCount: () => 1,
      getPrompt: () => '',
      isCurrent: () => isPresent.value,
    }),
  )!

  try {
    const probe = state.testProvider(provider, undefined, true)

    isPresent.value = false
    permission.resolve(true)
    await probe
    expect(runRequest).not.toHaveBeenCalled()
    expect(state.pending.value).toBeUndefined()
  } finally {
    scope.stop()
  }
})
