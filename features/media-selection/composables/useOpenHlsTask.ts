import * as v from 'valibot'
import { shallowRef } from 'vue'
import { browser } from '#imports'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import type {
  OpenBroadcastReplayRequestSchema,
  OpenHlsVideoRequestSchema,
} from '~/schemas/replay/request'

/**
 * Background request to open a broadcast replay or a captured HLS video.
 */
type OpenRequest = v.InferOutput<
  typeof OpenBroadcastReplayRequestSchema | typeof OpenHlsVideoRequestSchema
>

/**
 * Opens a task from a trusted click and ignores overlapping requests.
 *
 * @returns The opener and flags for pending or unacknowledged requests.
 */
export function useOpenHlsTask() {
  const isPending = shallowRef(false)
  const hasError = shallowRef(false)

  async function openTask(event: MouseEvent, request: OpenRequest) {
    if (!event.isTrusted || isPending.value) {
      return
    }

    isPending.value = true
    hasError.value = false

    try {
      const res: unknown = await browser.runtime.sendMessage(request)

      hasError.value = !v.is(AcknowledgementSchema, res)
    } catch {
      hasError.value = true
    } finally {
      isPending.value = false
    }
  }

  return {
    isPending,
    hasError,
    openTask,
  }
}
