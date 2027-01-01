import { onScopeDispose, reactive, shallowRef } from 'vue'
import { label, runRequest } from '../client'
import { AI_ACTIONS } from '../constants/messages'
import type { Ref } from 'vue'
import type { Provider } from '../types'

/**
 * Inputs for provider probes, model discovery and sample requests.
 */
interface UseProviderTestOptions {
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
   * Optional generated model choices.
   */
  const choices = reactive<Record<string, string[]>>({})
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

    try {
      if (!(await save(provider)) || controller.signal.aborted) {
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
        controller.signal.throwIfAborted()
        status.value = label('connected')
      } else if (model) {
        const result = await runRequest<{ text: string }[]>(
          { ...request, action: AI_ACTIONS.test },
          controller.signal,
        )

        controller.signal.throwIfAborted()
        status.value =
          result.map(item => item.text).join('\n\n') || label('empty')
      } else {
        const result = await runRequest<string[]>(
          { ...request, action: AI_ACTIONS.models },
          controller.signal,
        )

        controller.signal.throwIfAborted()
        choices[provider.id] = result
        status.value = String(result.length)
      }
    } catch (error) {
      if (!isDisposed) {
        status.value = label(error instanceof Error ? error.message : 'network')
      }
    } finally {
      pending.value = undefined
    }
  }

  return {
    pending,
    choices,
    testProvider,
  }
}
