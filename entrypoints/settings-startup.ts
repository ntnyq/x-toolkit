import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'

// Run independently of the module graph so a failed import still allows recovery.
export default defineUnlistedScript(() => {
  /**
   * This panel is removed only after Vue renders the settings shell.
   */
  const panel = document.querySelector('#settings-startup')
  /**
   * Reload the current URL, including the active settings fragment.
   */
  const retry = panel?.querySelector('button')

  if (retry) {
    // Read the compiled locale key directly before the app's i18n module loads.
    const { chrome } = globalThis as typeof globalThis & {
      chrome?: { i18n?: { getMessage: (key: string) => string } }
    }

    retry.addEventListener('click', () => location.reload())
    retry.textContent =
      chrome?.i18n?.getMessage('page_reloadTab') || retry.textContent
    // Avoid presenting a recovery action during a normal first paint.
    setTimeout(() => {
      if (retry.isConnected) {
        retry.hidden = false
      }
    }, 1000)
  }
})
