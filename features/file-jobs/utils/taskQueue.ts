import { isString } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import type { TaskUpdate } from '~/schemas/download/task'
import type { FileJobAction } from '~/schemas/fileJob/actions'
import type { FileJobProgress } from '../types'

/**
 * Commands for extension tasks, identified by negative queue IDs.
 */
const ActionSchema = v.strictObject({
  type: v.literal(FILE_JOB_MESSAGES.fileTaskAction),
  pageId: v.pipe(v.string(), v.uuid()),
  id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
  action: v.picklist(Object.values(FILE_JOB_ACTIONS)),
})

/**
 * Accepts validated commands from this extension outside a tab.
 *
 * @param pageId - Current converter document instance.
 * @param handle - Returns true to acknowledge a command for this tab.
 * @returns A function that unregisters the message listener.
 */
export function listenForFileActions(
  pageId: string,
  handle: (id: number, action: FileJobAction) => boolean,
) {
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab) {
      return
    }

    const parsed = v.safeParse(ActionSchema, message)

    if (
      parsed.success
      && parsed.output.pageId === pageId
      && handle(parsed.output.id, parsed.output.action)
    ) {
      respond({ ok: true })
    }
  }

  browser.runtime.onMessage.addListener(listener)

  return () => browser.runtime.onMessage.removeListener(listener)
}

/**
 * Sends progress or a terminal state to the background manager.
 *
 * @param pageId - Current converter document instance.
 * @param id - Extension queue ID assigned to the file task.
 * @param update - Current processing state or final result.
 * @returns Whether the manager acknowledged the update.
 */
export async function reportFileTask(
  pageId: string,
  id: number,
  update: TaskUpdate,
) {
  const response: unknown = await browser.runtime.sendMessage({
    type: FILE_JOB_MESSAGES.updateFileTask,
    pageId,
    id,
    update,
  })

  return v.is(AcknowledgementSchema, response)
}

/**
 * Registers a task for scheduling once its tab has source access.
 *
 * @param pageId - Current converter document instance.
 * @param id - Queue ID of the pending item.
 * @param retry - Requests another attempt for a previously stopped item.
 * @returns Whether the manager acknowledged readiness.
 */
export async function markFileTaskReady(
  pageId: string,
  id: number,
  retry: boolean,
) {
  const response: unknown = await browser.runtime.sendMessage({
    type: FILE_JOB_MESSAGES.readyFileTask,
    pageId,
    id,
    retry,
  })

  return v.is(AcknowledgementSchema, response)
}

/**
 * Maps converter progress to the shared queue format.
 *
 * @param progress - Conversion phase or frame counts reported by the encoder.
 * @returns A fetching total of zero until the encoder supplies frame counts.
 */
export function toTaskUpdate(progress: FileJobProgress): TaskUpdate {
  return {
    state: DOWNLOAD_STATES.inProgress,
    progress: isString(progress)
      ? progress === DOWNLOAD_PHASES.fetching
        ? { phase: DOWNLOAD_PHASES.fetching, completed: 0, total: 0 }
        : { phase: progress }
      : { phase: DOWNLOAD_PHASES.fetching, ...progress },
  }
}
