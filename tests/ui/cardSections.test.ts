import { expect, test } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CardSections from '~/features/post-card/components/CardSections.vue'

test('only style presets open initially and manual adjustments stay visible in the heading', async () => {
  const html = await renderToString(
    h(
      CardSections,
      { adjusted: true },
      {
        presets: () => 'Preset choices',
        adjust: () => 'Style controls',
      },
    ),
  )

  expect(html.match(/aria-expanded="true"/g)).toHaveLength(1)
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(5)
  expect(html).toContain('Preset choices')
  expect(html).toContain('postCard.adjusted')
  expect(html).not.toContain('Style controls')
})
