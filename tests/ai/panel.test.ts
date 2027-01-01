import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import {
  computed,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { renderToString } from 'vue/server-renderer'
import AiSelect from '~/features/ai/components/AiSelect.vue'
import Assistant from '~/features/ai/components/Assistant.vue'
import { useAssistantCandidates } from '~/features/ai/composables/useAssistantCandidates'
import {
  getProviderIcons,
  PROVIDER_ICONS,
} from '~/features/ai/constants/providerIcons'
import { readContext } from '~/features/ai/utils/editor'
import { createProvider, createSettings } from '~/features/ai/utils/model'
import { stubGlobals } from '../helpers/globals'

test('provider icons follow renamed endpoints and distinguish local ports', () => {
  const providers = [
    ['Local', 'http://localhost:11434/v1', PROVIDER_ICONS.Ollama],
    ['Local', 'http://localhost:1234/v1', PROVIDER_ICONS['LM Studio']],
    [
      'Work',
      'https://work.openai.azure.com/openai/v1',
      PROVIDER_ICONS['Azure OpenAI'],
    ],
    ['Work', 'https://api.deepseek.com', PROVIDER_ICONS.DeepSeek],
    ['Gemini', 'https://proxy.example', PROVIDER_ICONS.Gemini],
    ['Other', '', PROVIDER_ICONS.Custom],
  ] as const
  const connections = providers.map(([name, url]) => ({
    ...createProvider(),
    name,
    url,
  }))
  const icons = getProviderIcons(connections)

  expect(connections.map(provider => icons.get(provider.id))).toEqual(
    providers.map(([, , icon]) => icon),
  )
})

test('the automatic model displays the current provider even before the menu mounts', async () => {
  vi.stubGlobal('computed', computed)
  const html = await renderToString(
    h(AiSelect<string>, {
      label: 'Model',
      modelValue: '',
      options: [{ value: '', label: 'First model · Local' }],
    }),
  )

  expect(html).toContain('First model · Local')
  expect(html).toContain('role="combobox"')
})

test('an unset region shows a prompt distinct from an explicit empty choice', async () => {
  vi.stubGlobal('computed', computed)
  const html = await renderToString(
    h(AiSelect<string>, {
      label: 'English',
      placeholder: 'Select region or register',
      options: [{ value: '', label: 'Preserve original' }],
    }),
  )

  expect(html).toContain('Select region or register')
})

test('post actions open with request preview and collapsed preferences', async () => {
  const { window, document } = parseHTML(
    '<html><body><article></article></body></html>',
  )
  const editor = document.querySelector('article')!

  stubGlobals({
    window,
    document,
    computed,
    ref,
    shallowRef,
    useTemplateRef,
    watch,
    onMounted,
    onUnmounted,
    nextTick,
    location: new URL('https://x.com/home'),
  })
  const html = await renderToString(
    h(Assistant, {
      editor,
      settings: createSettings(),
      readOnly: true,
      handle: 'example',
      readContext: () => readContext(editor, new Map()),
      persistDefaults: async () => true,
    }),
  )

  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('ai.preferences')
  expect(html).toContain('ai.preview')
  expect(html).not.toContain('role="combobox"')
  expect(html).not.toContain('ai.privacy')
})

test('switching tasks restores the most recent matching batch and clears pending writeback', () => {
  const state = useAssistantCandidates({
    props: { readOnly: true, initialMode: 'summary' },
    resultsRef: shallowRef(null),
  })
  const batch = {
    task: 'summary',
    source: '',
    targetId: '1',
    refinement: '',
    model: 'test',
    language: 'en',
    style: '',
    items: [{ text: 'one' }, { text: 'two' }],
    mode: 'summary' as const,
  }

  state.history.value = [
    batch,
    { ...batch, mode: 'translate', items: [{ text: 'translation' }] },
    { ...batch, items: [{ text: 'latest' }] },
  ]
  state.version.value = 0
  state.selectCandidate(1)
  expect(state.current.value?.text).toBe('two')
  state.hasConsent.value = true
  state.replacement.value = { draft: 'new', version: 0, index: 1 }
  state.selectMode('translate')
  expect(state.current.value?.text).toBe('translation')
  expect(state.hasConsent.value).toBe(false)
  expect(state.replacement.value).toBeUndefined()
  state.selectMode('summary')
  expect(state.current.value?.text).toBe('latest')
  state.changeVersion(-1)
  expect(state.mode.value).toBe('translate')
  expect(state.index.value).toBe(0)
})
