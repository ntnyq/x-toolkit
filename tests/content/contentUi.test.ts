import { createDeferred } from '@ntnyq/utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createContentScriptContext } from '../helpers/contentScript'
import { stubGlobals } from '../helpers/globals'
import { defineContentScript } from '../helpers/wxt'

const historyObserver = vi.hoisted(() => vi.fn())

vi.mock('../../features/relationships/sync', () => ({
  observeRelationships: () => vi.fn(),
}))
vi.mock('../../entrypoints/content/browsingHistory', () => ({
  observeBrowsingHistory: historyObserver,
}))
vi.mock('../../features/player/components/PlayerTools.vue', () => ({
  default: 'PlayerTools',
}))
vi.mock('../../entrypoints/content/App.vue', () => ({
  default: './App.vue',
}))
vi.mock('../../entrypoints/content/InlineDownloadButton.vue', () => ({
  default: '~/entrypoints/content/InlineDownloadButton.vue',
}))
vi.mock('../../entrypoints/content/ToolbarDownloadButton.vue', () => ({
  default: '~/entrypoints/content/ToolbarDownloadButton.vue',
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

/**
 * Subset of shadow UI creation options observed by the lifecycle fixture.
 */
interface UiOptions {
  /**
   * Shadow host name distinguishing the panel from per-post controls.
   */
  name: string
  /**
   * Native element targeted by this UI.
   */
  anchor: unknown
  /**
   * Placement relative to the native anchor.
   */
  append?: string
  /**
   * Host styling applied outside the component's shadow root.
   */
  css?: string
  /**
   * Events stopped at the shadow boundary.
   */
  isolateEvents: string[]
  /**
   * Vue mounting callback supplied by the real content script.
   */
  onMount: (container: { lang?: string }) => { unmount: () => void }
  /**
   * Vue teardown callback supplied by the real content script.
   */
  onRemove?: (app: { unmount: () => void } | undefined) => void
}

/**
 * Executes the actual content entrypoint with a native-action-row and storage fixture.
 *
 * @param isToolbarButtonEnabled - Stored preference enabling the toolbar icon.
 * @param deferFirstControl - Whether to hold the first inline mount pending for lifecycle assertions.
 * @param position - Stored icon placement, including deliberately invalid fixture values.
 */
async function createContent(
  isToolbarButtonEnabled: unknown = false,
  deferFirstControl = false,
  position: unknown = 'actionRow',
  layout: 'classic' | 'redesign' | 'quoteOnly' | 'nested' = 'classic',
) {
  const attached = new Set<unknown>()
  const rendered: string[] = []
  const created: { options: UiOptions; mounted: boolean; removed: boolean }[] =
    []
  const { ctx, events, invalidate } = createContentScriptContext()
  const gate = createDeferred<void>()
  let deferred = deferFirstControl
  let actions = {}
  let postId = '123'
  const subscribers = new Set<(articles: unknown[]) => void>()
  const panelHost = { isConnected: true, style: {} }
  const append = vi.fn(() => {
    panelHost.isConnected = true
  })
  let extensionId: string | undefined = 'test'
  let changeSetting = (_value: unknown) => {}
  let changePosition = (_value: unknown) => {}
  const headerRow = { style: { display: 'flex', flexDirection: 'row' } }
  let menu: ReturnType<typeof createMenu> | undefined
  const article = {
    isConnected: true,
    querySelectorAll(selector: string) {
      if (selector.includes('video')) {
        return [{ closest: () => (layout === 'quoteOnly' ? {} : null) }]
      }

      if (layout === 'redesign' && !selector.includes('xds-menu-trigger')) {
        return []
      }

      return [createMenu(true), ...(menu ? [menu] : [])]
    },
    querySelector(selector: string) {
      if (selector.startsWith('[data-testid="reply"]')) {
        if (
          layout === 'redesign'
          && !selector.includes('data-engagement-action')
        ) {
          return null
        }

        return {
          closest: () => actions,
        }
      }

      if (selector === 'x-toolkit-download-button') {
        return attached.values().next().value ?? null
      }

      return {}
    },
  }
  const articles =
    layout === 'nested'
      ? [article, { ...article, parentElement: { closest: () => article } }]
      : [article]

  /**
   * Models More controls inside column wrappers, including a quoted-post decoy.
   */
  function createMenu(isQuoted = false) {
    const control = {
      parentElement: {
        parentElement: headerRow,
        style: { display: 'flex', flexDirection: 'column' },
      },
      closest(selector: string): unknown {
        if (selector === 'article') {
          return article
        }

        if (selector === 'button, [role="button"]') {
          return control
        }

        return isQuoted ? {} : null
      },
    }

    return control
  }

  let hidden = false

  function scan() {
    for (const callback of subscribers) {
      callback(!hidden && article.isConnected ? articles : [])
    }
  }

  menu = createMenu()
  let renderPanel = () => {}
  let panelProps: Record<string, unknown> = {}

  stubGlobals({
    document: {
      body: { append },
      querySelectorAll: () => (article.isConnected ? [article] : []),
    },
    window: new EventTarget(),
    location: new URL('https://x.com/home'),
    getComputedStyle: (element: { style: unknown }) => element.style,
  })
  vi.resetModules()
  using _vue = vi.doMock('vue', async importOriginal => ({
    ...(await importOriginal<typeof import('vue')>()),
    shallowRef,
    h(component: string, props: Record<string, unknown>) {
      if (component === './App.vue') {
        panelProps = props
      }

      rendered.push(component)

      return {}
    },
    createApp(options: { render: () => unknown }) {
      return {
        mount() {
          if (!rendered.length) {
            renderPanel = options.render
          }

          return options.render()
        },
        unmount() {},
      }
    },
  }))
  const browser = {
    storage: {
      local: { get: async () => ({}) },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: {
      get id() {
        return extensionId
      },
      onMessage: {
        addListener() {},
        removeListener() {
          if (!extensionId) {
            throw new Error('Extension context invalidated.')
          }
        },
      },
    },
  }

  using _imports = vi.doMock('#imports', () => ({
    defineContentScript,
    browser,
  }))
  using _preferences = vi.doMock(
    '../../features/preferences/utils/downloadPreferences',
    () => ({
      downloadButtonPositionSetting: {
        getValue: async () => position,
        watch(callback: (value: unknown) => void) {
          changePosition = callback

          return () => {
            changePosition = () => {}
          }
        },
      },
      toolbarButtonSetting: {
        getValue: async () => isToolbarButtonEnabled,
        watch(callback: (value: unknown) => void) {
          changeSetting = callback

          return () => {
            if (!extensionId) {
              throw new Error('Extension context invalidated.')
            }

            changeSetting = () => {}
          }
        },
      },
    }),
  )
  using _pageMedia = vi.doMock('../../entrypoints/content/pageMedia', () => ({
    createPageMedia() {
      return {
        snapshot: shallowRef({
          posts:
            layout === 'nested'
              ? [{ id: postId, media: [{ kind: 'photo' }] }]
              : [],
        }),
        resolveArticleEntryId: () => postId,
        requestCachedMedia() {},
        scan: () => scan(),
        observe(callback: (articles: unknown[]) => void) {
          subscribers.add(callback)
          scan()
        },
      }
    },
  }))
  using _shadow = vi.doMock('../../entrypoints/content/shadowUi', () => ({
    async createDisposableShadowRootUi(_context: unknown, options: UiOptions) {
      const record = { options, mounted: false, removed: false }

      created.push(record)

      if (options.name === 'x-toolkit-download-button' && deferred) {
        deferred = false
        await gate.promise
      }

      let app: { unmount: () => void } | undefined
      const ui = {
        shadowHost: options.name === 'x-toolkit' ? panelHost : { style: {} },
        mount() {
          record.mounted = true

          if (options.name === 'x-toolkit-download-button') {
            attached.add(ui.shadowHost)
          }

          app = options.onMount({})
        },
        remove() {
          record.removed = true
          attached.delete(ui.shadowHost)
          options.onRemove?.(app)
        },
      }

      ctx.onInvalidated(ui.remove)

      return ui
    },
  }))
  const { default: content } = await import('../../entrypoints/content')

  await content.main(ctx)
  await vi.advanceTimersByTimeAsync(0)

  return {
    created,
    panelHost,
    append,
    rendered,
    panel() {
      renderPanel()

      return panelProps
    },
    navigate(path = '/home') {
      events.dispatchEvent(
        Object.assign(new Event('wxt:locationchange'), {
          newUrl: new URL(path, location.href),
        }),
      )
    },
    attached,
    scan,
    setHidden(value: boolean) {
      hidden = value
      scan()
    },
    get actions() {
      return actions
    },
    get menuAnchor() {
      return menu?.parentElement
    },
    changePosition: (value: unknown) => changePosition(value),
    replaceMenu(isPresent = true) {
      menu = isPresent ? createMenu() : undefined
      scan()
    },
    changeUi: (value: unknown) => changeSetting(value),
    releaseControl: () => gate.resolve(),
    replacePost(id: string) {
      postId = id
      scan()
    },
    replaceActions() {
      actions = {}
      scan()
    },
    stop(extensionReloaded = false, detachApis = false) {
      if (detachApis) {
        Object.assign(browser, { storage: undefined, runtime: undefined })
      }

      if (extensionReloaded) {
        extensionId = undefined
      }

      invalidate()
    },
  }
}

test('exposes the documented shadow hosts for custom styles on X', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  expect(content.created.map(ui => ui.options.name)).toStrictEqual([
    'x-toolkit',
    'x-toolkit-download-button',
  ])
})

test('navigation clears history exclusions without closing the open media panel', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  const open = historyObserver.mock.lastCall?.[2]

  open('123', [1])
  expect(content.panel()).toMatchObject({
    isOpen: true,
    selectedPostId: '123',
    completedMedia: [1],
  })
  content.navigate()
  expect(content.panel()).toMatchObject({
    isOpen: true,
    selectedPostId: undefined,
    completedMedia: undefined,
  })
})

test('reloading the extension detaches its old panel even after the runtime goes away', async () => {
  const content = await createContent()

  expect(() => content.stop(true)).not.toThrow()
  expect(content.created[0]?.removed).toBe(true)
  expect(content.attached.size).toBe(0)
})

test('removes the panel when Chrome has already detached runtime and storage', async () => {
  const content = await createContent()

  expect(() => content.stop(true, true)).not.toThrow()
  expect(content.created[0]?.removed).toBe(true)
  expect(content.attached.size).toBe(0)
})

test('the legacy post control stays below the native action row by default', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  const control = content.created[1]

  expect(control?.options.anchor).toBe(content.actions)
  expect(control?.options.append).toBe('after')
  expect(content.rendered).toContain(
    '~/entrypoints/content/InlineDownloadButton.vue',
  )
})

test('nested articles sharing one photo and action row mount a single control', async ({
  onTestFinished,
}) => {
  const content = await createContent(false, false, 'actionRow', 'nested')

  onTestFinished(() => content.stop())
  expect(content.attached.size).toBe(1)
  expect(content.created).toHaveLength(2)
})

test('a pending mount yields to an existing button and recovers when it disappears', async ({
  onTestFinished,
}) => {
  const content = await createContent(false, true)

  onTestFinished(() => content.stop())
  const otherHost = {}

  content.attached.add(otherHost)
  content.releaseControl()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.attached.size).toBe(1)
  expect(content.created[1]?.mounted).toBe(false)
  expect(content.created[1]?.removed).toBe(true)
  content.scan()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created).toHaveLength(2)

  content.attached.delete(otherHost)
  content.scan()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.attached.size).toBe(1)
  expect(content.created[2]?.mounted).toBe(true)
})

test('the opted-in icon is appended inside the action row and isolates double-clicks', async ({
  onTestFinished,
}) => {
  const content = await createContent(true)

  onTestFinished(() => content.stop())
  const control = content.created[1]

  expect(control?.options.anchor).toBe(content.actions)
  expect(control?.options.append).toBe('last')
  expect(control?.options.isolateEvents).toContain('dblclick')
  expect(content.rendered).toContain(
    '~/entrypoints/content/ToolbarDownloadButton.vue',
  )
})

test('places controls at the redesigned engagement row and More menu', async ({
  onTestFinished,
}) => {
  const content = await createContent(true, false, 'actionRow', 'redesign')

  onTestFinished(() => content.stop())
  expect(content.created[1]?.options.anchor).toBe(content.actions)
  content.changePosition('postHeader')
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[2]?.options.anchor).toBe(content.menuAnchor)
  expect(content.attached.size).toBe(1)
})

test('skips a timeline post whose only player is in a quoted article', async ({
  onTestFinished,
}) => {
  const content = await createContent(false, false, 'actionRow', 'quoteOnly')

  onTestFinished(() => content.stop())
  expect(content.attached.size).toBe(0)
})

test('invalid toolbar settings use the legacy control on startup and after storage changes', async ({
  onTestFinished,
}) => {
  const content = await createContent('true')

  onTestFinished(() => content.stop())
  expect(content.created[1]?.options.append).toBe('after')
  content.changeUi(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[2]?.options.append).toBe('last')
  content.changeUi(1)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[3]?.options.append).toBe('after')
  expect(content.attached.size).toBe(1)
})

test('changing the setting remounts exactly one control and replaced action rows get a new anchor', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  content.changeUi(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.options.append).toBe('last')
  expect(content.attached.size).toBe(1)
  content.replaceActions()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[2]?.removed).toBe(true)
  expect(content.created[3]?.options.anchor).toBe(content.actions)
  content.changeUi(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[4]?.options.append).toBe('after')
  expect(content.attached.size).toBe(1)
})

test('an old pending mount is discarded when the UI setting changes', async ({
  onTestFinished,
}) => {
  const content = await createContent(false, true)

  onTestFinished(() => content.stop())
  expect(content.attached.size).toBe(0)
  content.changeUi(true)
  content.releaseControl()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.mounted).toBe(false)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.options.append).toBe('last')
  expect(content.attached.size).toBe(1)
})

test('mounts the new post control when a pending article is recycled', async ({
  onTestFinished,
}) => {
  const content = await createContent(false, true)

  onTestFinished(() => content.stop())
  content.replacePost('456')
  expect(content.created.length).toBe(2)
  content.releaseControl()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.mounted).toBe(false)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.mounted).toBe(true)
  expect(content.attached.size).toBe(1)
})

test('the header option places the icon before the owning More wrapper with space and isolated double-clicks', async ({
  onTestFinished,
}) => {
  const content = await createContent(true, false, 'postHeader')

  onTestFinished(() => content.stop())
  const control = content.created[1]

  expect(control?.options.anchor).toBe(content.menuAnchor)
  expect(control?.options.append).toBe('before')
  expect(control?.options.css ?? '').toMatch(/margin-inline-end: 8px/)
  expect(control?.options.isolateEvents).toContain('dblclick')
  expect(content.rendered).toContain(
    '~/entrypoints/content/ToolbarDownloadButton.vue',
  )
})

test('switching icon positions moves exactly one control and preserves the choice across legacy mode', async ({
  onTestFinished,
}) => {
  const content = await createContent(true)

  onTestFinished(() => content.stop())

  content.changePosition('postHeader')
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.options.anchor).toBe(content.menuAnchor)
  expect(content.attached.size).toBe(1)

  content.changeUi(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[3]?.options.anchor).toBe(content.actions)
  expect(content.created[3]?.options.append).toBe('after')

  content.changeUi(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[4]?.options.anchor).toBe(content.menuAnchor)
  expect(content.attached.size).toBe(1)

  content.changePosition('invalid')
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[5]?.options.anchor).toBe(content.actions)
  expect(content.created[5]?.options.append).toBe('last')
})

test('replaced or missing More controls remount without targeting quoted menus', async ({
  onTestFinished,
}) => {
  const content = await createContent(true, false, 'postHeader')

  onTestFinished(() => content.stop())

  content.replaceMenu()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.options.anchor).toBe(content.menuAnchor)

  content.replaceMenu(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[3]?.options.anchor).toBe(content.actions)
  expect(content.created[3]?.options.append).toBe('last')

  content.replaceMenu()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[4]?.options.anchor).toBe(content.menuAnchor)
  expect(content.attached.size).toBe(1)
})

test('a position change discards an older pending mount', async ({
  onTestFinished,
}) => {
  const content = await createContent(true, true)

  onTestFinished(() => content.stop())

  content.changePosition('postHeader')
  content.releaseControl()
  await vi.advanceTimersByTimeAsync(0)
  expect(content.created[1]?.mounted).toBe(false)
  expect(content.created[1]?.removed).toBe(true)
  expect(content.created[2]?.options.anchor).toBe(content.menuAnchor)
  expect(content.attached.size).toBe(1)
})

test('restores the same archive panel when X removes it during hydration', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  content.panelHost.isConnected = false
  content.scan()
  content.scan()
  expect(content.append).toHaveBeenCalledExactlyOnceWith(content.panelHost)
})

test.for([false, true])(
  'hidden connected articles release controls even with a pending mount (%s)',
  async (pending, { onTestFinished }) => {
    const content = await createContent(false, pending)

    onTestFinished(() => content.stop())
    content.setHidden(true)
    content.releaseControl()
    await vi.advanceTimersByTimeAsync(0)
    expect(content.created[1]?.removed).toBe(true)
    expect(content.attached.size).toBe(0)
    content.setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(content.attached.size).toBe(1)
  },
)

test('profile shortcuts follow each navigation destination before location updates', async ({
  onTestFinished,
}) => {
  const content = await createContent()

  onTestFinished(() => content.stop())
  content.navigate('/Alice')
  expect(content.panel()['profile']).toBe('alice')
  content.navigate('/Bob/media')
  expect(content.panel()['profile']).toBe('bob')
  content.navigate('/home')
  expect(content.panel()['profile']).toBeUndefined()
})
