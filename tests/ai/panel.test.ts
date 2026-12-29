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
import { readContext } from '~/features/ai/utils/editor'
import { createSettings } from '~/features/ai/utils/model'
import { stubGlobals } from '../helpers/globals'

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
