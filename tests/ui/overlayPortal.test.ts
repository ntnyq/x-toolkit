import { expect, test, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useOverlayPortal } from '../../composables/useOverlayPortal'
import { useOverlayTarget } from '../../composables/useOverlayTarget'

vi.mock('../../composables/useOverlayTarget', () => ({
  useOverlayTarget: vi.fn(),
}))

test('portals render inline until the owning shadow surface is mounted', () => {
  const target = shallowRef<HTMLElement | null>(null)

  vi.mocked(useOverlayTarget).mockReturnValueOnce(target)
  const { portal } = useOverlayPortal({
    onOpenChange: vi.fn(),
    onEscapeKeyDown: vi.fn(),
  })

  expect(portal.value).toEqual({ to: undefined, disabled: true })
  const container = new EventTarget() as HTMLElement

  target.value = container
  expect(portal.value.to).toBe(container)
  expect(portal.value.disabled).toBe(false)
  target.value = null
  expect(portal.value.disabled).toBe(true)
})

test('standalone pages keep the default portal destination', () => {
  const { portal } = useOverlayPortal({
    onOpenChange: vi.fn(),
    onEscapeKeyDown: vi.fn(),
  })

  expect(portal.value).toEqual({ to: undefined, disabled: false })
})

test('the current overlay can cancel Escape before the root closes', () => {
  const onOpenChange = vi.fn()
  const onEscapeKeyDown = vi.fn((event: KeyboardEvent) =>
    event.preventDefault(),
  )
  const { handleEscape } = useOverlayPortal({ onOpenChange, onEscapeKeyDown })

  handleEscape(new Event('keydown', { cancelable: true }) as KeyboardEvent)
  expect(onOpenChange).not.toHaveBeenCalled()
  onEscapeKeyDown.mockImplementation(() => {})
  handleEscape(new Event('keydown', { cancelable: true }) as KeyboardEvent)
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
})
