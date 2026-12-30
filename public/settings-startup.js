// Run independently of the module graph so a failed import still allows recovery.
{
  /**
   * This panel is removed only after Vue renders the settings shell.
   */
  const panel = document.querySelector('#settings-startup')
  /**
   * Reload the current URL, including the active settings fragment.
   */
  const retry = panel?.querySelector('button')

  if (retry) {
    retry.addEventListener('click', () => location.reload())
    retry.textContent =
      globalThis.chrome?.i18n?.getMessage('page_reloadTab') || retry.textContent
    // Avoid presenting a recovery action during a normal first paint.
    setTimeout(() => {
      if (retry.isConnected) {
        retry.hidden = false
      }
    }, 1000)
  }
}
