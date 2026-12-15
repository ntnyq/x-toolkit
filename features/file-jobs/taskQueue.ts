import * as v from 'valibot'
import { browser } from '#imports'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import type { TaskUpdate } from '~/schemas/replay/queue'
import type { FileJobProgress } from './fileJob'

const ActionSchema = v.strictObject({
  type: v.literal('file-task-action'),
  id: SafeIntegerSchema,
  action: v.picklist(['cancel', 'retry']),
})

export function listenForFileActions(
  handle: (id: number, action: 'cancel' | 'retry') => boolean,
) {
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab) {
      return
    }

    const parsed = v.safeParse(ActionSchema, message)

    if (parsed.success && handle(parsed.output.id, parsed.output.action)) {
      respond({ ok: true })
    }
  }

  browser.runtime.onMessage.addListener(listener)

  return () => browser.runtime.onMessage.removeListener(listener)
}

export async function reportFileTask(
  id: number,
  update: TaskUpdate,
  retry = false,
) {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'update-file-task',
    id,
    update,
    retry,
  })

  return v.parse(
    v.object({ ok: v.boolean(), waiting: v.optional(v.boolean()) }),
    response,
  )
}

export async function waitForFileSlot(
  id: number,
  signal: AbortSignal,
  retry: boolean,
) {
  while (!signal.aborted) {
    const result = await reportFileTask(
      id,
      { state: 'in_progress', progress: { phase: 'waiting' } },
      retry,
    )

    if (result.ok) {
      return
    }

    if (!result.waiting) {
      throw new DOMException('Cancelled', 'AbortError')
    }

    await new Promise(resolve => setTimeout(resolve, 500))
  }

  signal.throwIfAborted()
}

export function fileProgress(progress: FileJobProgress): TaskUpdate {
  return {
    state: 'in_progress',
    progress:
      typeof progress === 'string'
        ? progress === 'fetching'
          ? { phase: 'fetching', completed: 0, total: 0 }
          : { phase: progress }
        : { phase: 'fetching', ...progress },
  }
}
