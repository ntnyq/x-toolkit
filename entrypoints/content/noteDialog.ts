import { i18n } from '#i18n'
import { browser } from '#imports'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import type * as v from 'valibot'
import type { NoteFrameRequestSchema, NoteTarget } from '~/features/notes'
import type { Viewer } from '~/schemas/browsing-history/model'

/**
 * Keep the editor independent of the original row or transient hover card.
 * @param getViewer - Recheck the active account before handing over a target.
 * @returns One modal and its extension-only request handler per tab.
 */
export function createNoteDialog(getViewer: () => Viewer | undefined) {
  let session:
    | {
        token: string
        target: NoteTarget
        dialog: HTMLDialogElement
        host: HTMLElement
        theme: string
        claimed: boolean
        timer: number
      }
    | undefined

  /**
   * Restore the page even when a pending frame never finished loading.
   */
  function close() {
    if (!session) {
      return
    }

    window.clearTimeout(session.timer)
    session.dialog.close()
    session.host.remove()
    session = undefined
  }

  /**
   * @param target - Both account IDs fixed at the time of the click.
   * @param theme - X background variant for the embedded extension document.
   */
  function open(target: NoteTarget, theme: string) {
    if (session) {
      return
    }

    // The frame owns keyboard events and IndexedDB. Its URL contains no account or note data.
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'closed' })
    const dialog = document.createElement('dialog')
    const frame = document.createElement('iframe')
    const token = crypto.randomUUID()

    dialog.style.cssText =
      'position:fixed;inset:0;margin:0;padding:0;border:0;width:100%;height:100%;max-width:none;max-height:none;background:transparent'
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0'
    frame.title = i18n.t('notes.open', [target.author])
    frame.src = `${browser.runtime.getURL('/note.html')}#${token}`
    dialog.addEventListener('cancel', close)
    dialog.append(frame)
    shadow.append(dialog)
    // Release the modal if the browser blocks or fails to load the frame.
    session = {
      token,
      target,
      dialog,
      host,
      theme,
      claimed: false,
      timer: window.setTimeout(close, 8000),
    }
    document.body.append(host)
    dialog.showModal()
  }

  /**
   * Discard a detached editor or a draft belonging to the previous viewer.
   * @param viewer - Navigation snapshot from the latest page scan.
   */
  function reconcile(viewer = getViewer()) {
    if (
      session
      && (!session.host.isConnected
        || viewer?.viewerId !== session.target.viewerId)
    ) {
      close()
    }
  }

  return {
    open,
    close,
    reconcile,
    /**
     * Consume the random token once and only in the originating tab.
     * @param message - Validated request routed by the background.
     * @returns Public identities and theme for the authorized frame only.
     */
    handleFrame(message: v.InferOutput<typeof NoteFrameRequestSchema>) {
      if (!session || message.token !== session.token) {
        return null
      }

      if (
        message.type === NOTE_MESSAGES.closeNoteFrame
        || getViewer()?.viewerId !== session.target.viewerId
      ) {
        close()

        return null
      }

      if (session.claimed) {
        return null
      }

      session.claimed = true
      window.clearTimeout(session.timer)

      return {
        target: session.target,
        theme: session.theme,
      }
    },
  }
}
