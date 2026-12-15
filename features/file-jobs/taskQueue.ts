import { isString } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import type { TaskUpdate } from '~/schemas/download/task'
import type { FileJobProgress } from './fileJob'

const ActionSchema = v.strictObject({
  type: v.literal('file-task-action'),
  id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
  action: v.picklist(['start', 'cancel', 'retry']),
})

export function listenForFileActions(
  handle: (id: number, action: 'start' | 'cancel' | 'retry') => boolean,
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

export async function reportFileTask(id: number, update: TaskUpdate) {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'update-file-task',
    id,
    update,
  })

  return v.is(AcknowledgementSchema, response)
}

export async function readyFileTask(id: number, retry: boolean) {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'ready-file-task',
    id,
    retry,
  })

  return v.is(AcknowledgementSchema, response)
}

export function fileProgress(progress: FileJobProgress): TaskUpdate {
  return {
    state: 'in_progress',
    progress: isString(progress)
      ? progress === 'fetching'
        ? { phase: 'fetching', completed: 0, total: 0 }
        : { phase: progress }
      : { phase: 'fetching', ...progress },
  }
}
