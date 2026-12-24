import { parseDate } from '@internationalized/date'
import { expect, test, vi } from 'vitest'
import { computed, shallowRef } from 'vue'
import DateRangePicker from '../../components/shared/DateRangePicker.vue'
import { stubGlobals } from '../helpers/globals'
import { setupComponent } from '../helpers/vueComponent'
import type { DateRange } from 'reka-ui'
import type { ComputedRef, Ref } from 'vue'

vi.mock('vue', async importOriginal => ({
  ...(await importOriginal<typeof import('vue')>()),
  useSSRContext() {
    return {
      modules: new Set(),
    }
  },
}))

test('calendar edits keep the previous range until both inclusive days are chosen', () => {
  stubGlobals({ computed, shallowRef })
  const emit = vi.fn()
  const picker = setupComponent<
    { from: string; to: string },
    {
      initialRange: ComputedRef<DateRange>
      open: Ref<boolean>
      selectRange: (range: DateRange) => void
    }
  >(DateRangePicker, { from: '2024-02-29', to: '2024-03-01' }, emit)

  expect(picker.initialRange.value.start?.toString()).toBe('2024-02-29')
  expect(picker.initialRange.value.end?.toString()).toBe('2024-03-01')
  const start = parseDate('2024-03-10')

  picker.open.value = true
  picker.selectRange({ start, end: undefined })
  expect(emit).not.toHaveBeenCalled()
  expect(picker.open.value).toBe(true)
  picker.selectRange({ start, end: start })
  expect(emit).toHaveBeenCalledExactlyOnceWith(
    'select',
    '2024-03-10',
    '2024-03-10',
  )
  expect(picker.open.value).toBe(false)
})
