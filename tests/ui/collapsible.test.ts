import { expect, test } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'

test.each([false, true])(
  'a disclosure with defaultOpen=%s renders its title and defers the closed body',
  async defaultOpen => {
    const html = await renderToString(
      h(
        CollapsibleSection,
        { defaultOpen },
        {
          title: () => 'Rank comparison',
          default: () => 'Reply rows',
        },
      ),
    )

    expect(html).toContain('Rank comparison')
    expect(html).toContain(`aria-expanded="${defaultOpen}"`)
    expect(html.includes('Reply rows')).toBe(defaultOpen)
  },
)
