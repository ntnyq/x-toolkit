import { expect, test, vi } from 'vitest'

vi.mock('~/entrypoints/interaction-circle/App.vue', () => ({
  default: {},
}))
vi.mock('~/utils/i18n', () => ({
  initializeLocalizedDocument: vi.fn(),
}))

test('preserves cached views and disposes each permanently closed circle document', async () => {
  for (let i = 0; i < 12; i++) {
    vi.resetModules()
    const window = new EventTarget()
    const app = { mount: vi.fn(), unmount: vi.fn() }

    vi.stubGlobal('window', window)
    vi.stubGlobal('createApp', () => app)
    await import('~/entrypoints/interaction-circle/main')
    expect(app.mount).toHaveBeenCalledExactlyOnceWith('#app')
    window.dispatchEvent(
      Object.assign(new Event('pagehide'), { persisted: true }),
    )
    expect(app.unmount).not.toHaveBeenCalled()
    window.dispatchEvent(
      Object.assign(new Event('pagehide'), { persisted: false }),
    )
    expect(app.unmount).toHaveBeenCalledOnce()
  }
})
