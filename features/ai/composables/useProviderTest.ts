import { onScopeDispose, reactive, shallowRef, watch } from 'vue'
import { label, runRequest } from '../client'
import { AI_ACTIONS } from '../constants/messages'
import type { Ref } from 'vue'
import type { Provider } from '../types'

/**
 * Inputs for provider probes, model discovery and sample requests.
 */
interface UseProviderTestOptions {
  /**
   * Whether the draft still contains this provider.
   */
  isCurrent?: (provider: Provider) => boolean
  /**
   * Validate and persist the selected connection first.
   */
  save: (provider: Provider) => Promise<boolean>
  /**
   * Current sample prompt, never live post content.
   */
  getPrompt: () => string
  /**
   * Requested sample count.
   */
  getCount: () => number
  /**
   * Visible settings feedback.
   */
  status: Ref<string>
}

/**
 * Manage provider probes, model discovery and sample requests.
 * @param options - State shared with the owning component.
 * @returns State and handlers scoped to this component.
 */
export function useProviderTest(options: UseProviderTestOptions) {
  const { save, getPrompt, getCount, status } = options
  /**
   * Discovered models keyed by provider ID.
   */
  const modelsByProviderId = reactive<Record<string, string[]>>({})
  /**
   * Pending model probe, aborted on navigation.
   */
  const pending = shallowRef<AbortController>()

  let isDisposed = false

  onScopeDispose(() => {
    isDisposed = true
    pending.value?.abort()
  })

  /**
   * Probe a saved endpoint without using any live X text.
   * @param provider - Selected connection.
   * @param model - Model to test, omitted to enumerate models.
   * @param probe - Check reachability independently of model listing support.
   */
  async function testProvider(
    provider: Provider,
    model?: string,
    probe = false,
  ) {
    if (isDisposed || pending.value) {
      return
    }

    const controller = new AbortController()

    pending.value = controller
    let isObsolete = false
    const { id, url, protocol } = provider
    const isCurrent = () =>
      !isObsolete
      && provider.id === id
      && provider.url === url
      && provider.protocol === protocol
      && (options.isCurrent?.(provider) ?? true)
    // Invalidate even when an edit is immediately undone.
    const stopWatching = watch(
      isCurrent,
      current => {
        if (!current) {
          isObsolete = true
          controller.abort()
          status.value = ''
          delete modelsByProviderId[id]
        }
      },
      { flush: 'sync' },
    )

    try {
      if (
        !(await save(provider))
        || controller.signal.aborted
        || !isCurrent()
      ) {
        return
      }

      status.value = '…'
      const request = {
        model: model || '',
        provider: provider.id,
        destination: provider.url,
        prompt: model ? getPrompt() : '',
        count: model ? getCount() : 1,
      }

      if (probe) {
        await runRequest(
          { ...request, action: AI_ACTIONS.probe },
          controller.signal,
        )

        if (!isCurrent()) {
          return
        }

        controller.signal.throwIfAborted()
        status.value = label('connected')
      } else if (model) {
        const result = await runRequest<{ text: string }[]>(
          { ...request, action: AI_ACTIONS.test },
          controller.signal,
        )

        if (!isCurrent()) {
          return
        }

        controller.signal.throwIfAborted()
        status.value =
          result.map(item => item.text).join('\n\n') || label('empty')
      } else {
        const result = await runRequest<string[]>(
          { ...request, action: AI_ACTIONS.models },
          controller.signal,
        )

        if (!isCurrent()) {
          return
        }

        controller.signal.throwIfAborted()
        modelsByProviderId[provider.id] = result
        status.value = String(result.length)
      }
    } catch (error) {
      if (!isDisposed && isCurrent()) {
        status.value = label(error instanceof Error ? error.message : 'network')
      }
    } finally {
      stopWatching()
      pending.value = undefined
    }
  }

  return {
    pending,
    modelsByProviderId,
    testProvider,
  }
}
