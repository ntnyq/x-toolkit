import { parseHTML } from 'linkedom'
import { expect, test } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'

test.each([false, true])(
  'localizes the JSON picker with multiple=%s',
  async multiple => {
    const html = await renderToString(
      h(JsonFilePicker, {
        label: 'Report',
        multiple,
        disabled: multiple,
        fileName: multiple ? 'one.json, two.json' : '',
      }),
    )
    const { document } = parseHTML(html)
    const input = document.querySelector('input[type=file]')
    const button = document.querySelector('button')

    expect(input?.hasAttribute('hidden')).toBe(true)
    expect(input?.hasAttribute('multiple')).toBe(multiple)
    expect(input?.getAttribute('accept')).toBe('.json,application/json')
    expect(button?.hasAttribute('disabled')).toBe(multiple)
    expect(button?.textContent).toContain(
      multiple ? 'common.chooseFiles' : 'common.chooseFile',
    )
    const status = document.querySelector('[role=status]')

    expect(button?.getAttribute('aria-describedby')).toBe(status?.id)
    expect(status?.textContent).toBe(
      multiple ? 'one.json, two.json' : 'common.noFile',
    )
  },
)
