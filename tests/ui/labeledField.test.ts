import { parseHTML } from 'linkedom'
import { expect, test } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'

test('repeated fields associate each label with its own editor without wrapping editable text', async () => {
  const html = await renderToString(
    h(
      'form',
      [Input, Textarea].map(control =>
        h(
          LabeledField,
          { label: 'Notes' },
          {
            default: ({ id }: { id: string }) => h(control, { id }),
          },
        ),
      ),
    ),
  )
  const { document } = parseHTML(html)
  const ids = Array.from(document.querySelectorAll('label'), label =>
    label.getAttribute('for'),
  )

  expect(new Set(ids).size).toBe(2)
  expect(ids).toEqual(
    Array.from(document.querySelectorAll('input, textarea'), field => field.id),
  )
  expect(document.querySelector('label input, label textarea')).toBeNull()
})
