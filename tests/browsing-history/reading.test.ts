import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { browser } from '#imports'
import { observeReading } from '~/entrypoints/content/reading'
import { getReadingSource } from '~/features/browsing/utils/model'
import { useReadingPreferences } from '~/features/preferences/composables/useReadingPreferences'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import { createContentScriptContext } from '../helpers/contentScript'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'

const send = vi.hoisted(() => vi.fn())

vi.mock('#imports', () => ({
  browser: {
    runtime: { sendMessage: send },
    storage: {
      local: {
        async get() {
          return {
            reading: { enabled: true, display: 'dim' },
          }
        },
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}))
vi.mock('#i18n', () => ({
  i18n: { t: (key: string) => key },
}))
vi.mock('~/entrypoints/content/articleMedia', () => ({
  resolveArticlePostId: (node: { id: string }) => node.id,
}))
vi.mock('~/entrypoints/content/browsingHistory', () => ({
  canRecord: () => true,
  canTrackReading: () => true,
}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

test('sends a single reading edit and reports a rejected write to the editor', async () => {
  const scope = effectScope()
  const settings = scope.run(useReadingPreferences)!

  await Promise.resolve()
  send.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await settings.save('enabled', false)
  expect(send).toHaveBeenCalledWith({
    type: 'save-reading',
    key: 'enabled',
    previous: true,
    value: false,
  })
  expect(settings.hasError.value).toBe(true)
  await settings.save('enabled', false)
  expect(settings.hasError.value).toBe(false)
  scope.stop()
})

test('separates lists and bookmarks from unsupported or private routes', () => {
  expect(getReadingSource('https://x.com/i/lists/123')).toBe('lists')
  expect(getReadingSource('https://x.com/i/bookmarks')).toBe('bookmarks')
  expect(getReadingSource('https://x.com/messages')).toBeUndefined()
  expect(getReadingSource('https://x.com/explore')).toBeUndefined()
})

test('interrupts dwell on blur, defers styling until exit and resets a recycled row', async () => {
  vi.useFakeTimers()
  const { ctx, events, invalidate } = createContentScriptContext()
  const scope = effectScope()
  let top = 0
  const node = {
    id: '101',
    isConnected: true,
    dataset: {},
    getBoundingClientRect() {
      return {
        top,
        bottom: top + 200,
        left: 0,
        right: 300,
        width: 300,
        height: 200,
      }
    },
  }
  let scan = () => {}
  const page = {
    scan: () => scan(),
    snapshot: shallowRef({}),
    observe(callback: (nodes: unknown[]) => void) {
      scan = () => callback([node])
      scan()

      return vi.fn()
    },
  } as unknown as ReturnType<typeof createPageMedia>

  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('location', { href: 'https://x.com/home' })
  vi.stubGlobal('innerHeight', 600)
  vi.stubGlobal('innerWidth', 350)
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    hasFocus: () => true,
    head: { append: vi.fn() },
    createElement() {
      return {
        remove: vi.fn(),
      }
    },
  })
  send.mockImplementation(async request =>
    request.operation.action === ACTIVITY_ACTIONS.lookup ? [] : true,
  )
  const reading = scope.run(() =>
    observeReading(ctx, page, () => '12', useReadingPreferences().preferences),
  )!

  await vi.advanceTimersByTimeAsync(1200)
  events.dispatchEvent(new Event('blur'))
  await vi.advanceTimersByTimeAsync(600)
  expect(send).toHaveBeenCalledTimes(1)
  events.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(1500)
  expect(send).toHaveBeenLastCalledWith({
    type: 'visits-activity',
    viewerId: '12',
    operation: { action: ACTIVITY_ACTIONS.mark, ids: ['101'] },
  })
  expect(node.dataset).toEqual({})
  Object.assign(document, { documentElement: { hasAttribute: () => true } })
  scan()
  await vi.advanceTimersByTimeAsync(2000)
  expect(send).toHaveBeenCalledTimes(2)
  expect(node.dataset).toEqual({})
  Object.assign(document, { documentElement: { hasAttribute: () => false } })
  top = 601
  scan()
  top = 0
  scan()
  expect(node.dataset).toEqual({ xtkRead: 'dim' })
  const article = node as unknown as Element
  const click = { isTrusted: true }

  expect(reading.readByArticle.get(article)).toBe(true)
  await reading.toggleRead(article, '101', click)
  expect(reading.readByArticle.get(article)).toBe(false)
  expect(send).toHaveBeenLastCalledWith({
    type: 'visits-activity',
    viewerId: '12',
    operation: { action: ACTIVITY_ACTIONS.unmark, ids: ['101'] },
  })
  expect(reading.getLoadedIds()).toEqual(['101'])
  node.isConnected = false
  expect(reading.getLoadedIds()).toEqual([])
  node.isConnected = true
  node.id = '102'
  expect(reading.getLoadedIds()).toEqual([])
  await reading.toggleRead(article, '101', click)
  expect(send).toHaveBeenCalledTimes(3)
  scan()
  expect(node.dataset).toEqual({})
  scope.stop()
  vi.mocked(browser.storage.onChanged.removeListener).mockImplementationOnce(
    () => {
      throw new Error('Extension context invalidated.')
    },
  )
  expect(invalidate).not.toThrow()
})
