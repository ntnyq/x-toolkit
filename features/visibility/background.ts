import * as v from 'valibot'
import { browser } from '#imports'
import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import { VISIBILITY_PORT_NAME } from './constants/checks'
import { runAutomatic, SampleLimitsSchema } from './utils/automatic'
import { SnapshotSchema } from './utils/profile'

/**
 * Accept only bounded samples and counts from the profile panel.
 */
const RequestSchema = v.strictObject({
  snapshot: SnapshotSchema,
  limits: SampleLimitsSchema,
})

/**
 * Bind each run to one top-level profile document and its browser window.
 */
export function registerVisibilityService() {
  const running = new Set<number>()

  browser.runtime.onConnect?.addListener(port => {
    if (port.name !== VISIBILITY_PORT_NAME) {
      return
    }

    const sender = port.sender
    const tabId = sender?.tab?.id
    const author = extractProfileHandleFromUrl(sender?.tab?.url ?? sender?.url)

    if (
      !sender
      || sender.id !== browser.runtime.id
      || sender.frameId !== 0
      || tabId === undefined
      || !author
      || running.has(tabId)
    ) {
      port.disconnect()

      return
    }

    const controller = new AbortController()

    port.onDisconnect.addListener(() => controller.abort())
    port.onMessage.addListener(async message => {
      const request = v.safeParse(RequestSchema, message)

      if (
        !request.success
        || request.output.snapshot.signals.protected
        || request.output.snapshot.author.toLowerCase() !== author
        || running.has(tabId)
      ) {
        port.disconnect()
        controller.abort()

        return
      }

      const { snapshot, limits } = request.output

      running.add(tabId)

      try {
        const report = await runAutomatic(
          snapshot,
          controller.signal,
          (action, parent) => {
            if (!controller.signal.aborted) {
              port.postMessage({ action, parent })
            }
          },
          limits,
          sender.tab?.windowId,
        )

        if (!controller.signal.aborted) {
          port.postMessage({ report })
        }
      } catch {
        port.disconnect()
      } finally {
        running.delete(tabId)
      }
    })
  })
}
