import { browser } from '#imports'
import { VISIBILITY_PORT_NAME } from './constants/checks'
import type { runAutomatic } from './utils/automatic'

/**
 * Keep progress and evidence on a private extension port until completion.
 * @param snapshot - Current profile identity and captured samples.
 * @param signal - Cancel when leaving the profile or stopping the check.
 * @param progress - Update the panel as each background tab advances.
 * @param limits - Requested post and conversation counts.
 * @returns The same observations as the standalone report.
 */
export const runBackgroundCheck: typeof runAutomatic = (
  snapshot,
  signal,
  progress,
  limits,
) =>
  new Promise((resolve, reject) => {
    const port = browser.runtime.connect({ name: VISIBILITY_PORT_NAME })
    const close = () => {
      signal.removeEventListener('abort', close)
      port.disconnect()
      reject(new Error('Visibility check interrupted'))
    }

    signal.addEventListener('abort', close, { once: true })
    port.onDisconnect.addListener(close)
    port.onMessage.addListener(message => {
      if (message.report) {
        signal.removeEventListener('abort', close)
        resolve(message.report)
        port.disconnect()
      } else {
        progress(message.action, message.parent)
      }
    })
    port.postMessage({ snapshot, limits })
  })
