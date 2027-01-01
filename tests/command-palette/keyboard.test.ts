import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import { usePaletteKeyboard } from '~/features/command-palette/composables/usePaletteKeyboard'

test('preedit text stays out of the palette and committed text dispatches exactly once', () => {
  const { window, document } = parseHTML('<html><body><input></body></html>')

  vi.stubGlobal('HTMLInputElement', window.HTMLInputElement)
  vi.stubGlobal('Event', window.Event)
  const input = document.querySelector('input')!
  const execute = vi.fn()
  const finishEdit = vi.fn()
  const keyboard = usePaletteKeyboard({
    execute,
    finishEdit,
    pinRow: vi.fn(),
    editShortcut: vi.fn(),
    openActions: vi.fn(),
  })
  const committed = vi.fn()

  input.addEventListener('input', keyboard.handleInput)
  document.body.addEventListener('input', committed)
  input.addEventListener('compositionend', event =>
    keyboard.handleCompositionEnd(event as CompositionEvent),
  )
  keyboard.editingId.value = 'sample'
  keyboard.handleCompositionStart()
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
  const escape = {
    key: 'Escape',
    stopPropagation: vi.fn(),
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent

  keyboard.handleKeydown(escape)
  expect(finishEdit).not.toHaveBeenCalled()
  expect(committed).not.toHaveBeenCalled()
  input.dispatchEvent(new window.Event('compositionend'))
  expect(committed).toHaveBeenCalledTimes(1)
  keyboard.handleKeydown(escape)
  expect(finishEdit).toHaveBeenCalledOnce()
  expect(execute).not.toHaveBeenCalled()
})
