import { createApp, h, shallowRef } from 'vue'
import { createDisposableShadowRootUi } from '~/entrypoints/content/shadowUi'
import RelationshipFilter from '../components/RelationshipFilter.vue'
import { LIST_FILTERS } from '../constants/directory'
import { createListSession, findUserList } from './list'
import type { ContentScriptContext } from '#imports'
import type { ListFilter } from '../types/directory'
import type { Relationship } from './model'

/**
 * Own one toolbar per active list. The native list keeps all its event handlers.
 * @param ctx - Content script lifetime.
 * @param users - Current viewer's handle index.
 * @returns Route-aware reconciliation and cleanup.
 */
export function createRelationshipFilter(
  ctx: ContentScriptContext,
  users: ReadonlyMap<string, Relationship>,
) {
  const session = createListSession(users)
  const selection = shallowRef<ListFilter>('all')
  const counts = shallowRef(session.apply([], 'all'))
  let key = ''
  let anchor: HTMLElement | undefined
  let version = 0
  let mounted: { host: HTMLElement; remove: () => void } | undefined
  let isScheduled = false
  const style = document.createElement('style')

  style.textContent = '[data-xtk-relationship-hidden]{display:none!important}'

  /**
   * Restore filtered cells before removing the toolbar or replacing its anchor.
   */
  function detach() {
    version++
    anchor = undefined
    mounted?.remove()
    mounted = undefined
    session.clear()
    style.remove()
  }

  /**
   * Invalidate pending mounts when leaving a list or changing accounts.
   */
  function clear() {
    key = ''
    selection.value = 'all'
    detach()
  }

  /**
   * Recheck the anchor after WXT asynchronously loads the extension stylesheet.
   * @param target - Stable non-virtualized list boundary.
   */
  async function mount(target: HTMLElement) {
    const revision = version
    const ui = await createDisposableShadowRootUi(ctx, {
      name: 'x-toolkit-relationship-filter',
      position: 'inline',
      anchor: target,
      append: 'before',
      isolateEvents: ['click', 'dblclick', 'keydown', 'keyup', 'keypress'],
      css: ':host{display:block!important;min-width:0!important;width:100%!important}body{background:transparent}',
      /**
       * Bind the shadow UI to the current selection without rebuilding the list.
       * @param container - WXT's isolated container.
       * @returns The Vue app for disposal when X replaces the list.
       */
      onMount(container) {
        const app = createApp({
          render() {
            return h(RelationshipFilter, {
              counts: counts.value,
              modelValue: selection.value,
              'onUpdate:modelValue': (value: ListFilter) => {
                selection.value = value
                update()
              },
            })
          },
        })

        app.mount(container)

        return app
      },
      onRemove: app => app?.unmount(),
    })

    if (revision !== version || ctx.isInvalid || !target.isConnected) {
      ui.remove()

      if (revision === version) {
        detach()
      }

      return
    }

    ui.mount()
    mounted = { host: ui.shadowHost, remove: () => ui.remove() }
    document.head.append(style)
    update()
  }

  /**
   * Reconcile X's virtual rows after a render or a filter selection.
   */
  function update() {
    if (!key || ctx.isInvalid) {
      return
    }

    const list = findUserList()

    if (!list) {
      if (anchor) {
        detach()
      }

      return
    }

    if (anchor !== list.anchor || (mounted && !mounted.host.isConnected)) {
      detach()
      anchor = list.anchor
      const revision = version

      mount(anchor).catch(() => {
        if (revision === version) {
          detach()
        }
      })

      return
    }

    if (!mounted) {
      return
    }

    const next = session.apply(list.rows, selection.value)

    if (LIST_FILTERS.some(item => counts.value[item] !== next[item])) {
      counts.value = next
    }
  }

  /**
   * Coalesce a mutation batch with its associated relationship observations.
   * @param route - List identity, empty outside supported routes.
   */
  function schedule(route: string) {
    if (route !== key) {
      clear()
      key = route
    }

    if (!key || isScheduled) {
      return
    }

    isScheduled = true
    queueMicrotask(() => {
      isScheduled = false
      update()
    })
  }

  return {
    schedule,
    clear,
  }
}
