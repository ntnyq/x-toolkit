/**
 * Only public X composers use these editor IDs.
 */
export const EDITORS =
  '[data-composer] [data-compose-post-id] textarea[aria-autocomplete="list"],[contenteditable="true"][data-testid^="tweetTextarea_"],[data-testid^="tweetTextarea_"] [contenteditable="true"]'

/**
 * Resolve the actual toolbar, without crossing into a different editor.
 * @param editor - Native compose element.
 */
export function findToolbar(editor: HTMLElement) {
  if (editor.tagName === 'TEXTAREA') {
    const composer = editor.closest('[data-composer]')
    const row = editor.closest('[data-compose-post-id]')
    const list =
      row?.querySelector('[data-truncated-list]')
      ?? composer?.querySelector('[data-truncated-list]')

    // Leave the native overflow list in charge of hiding its own actions.
    return (
      list?.parentElement
      ?? composer?.querySelector<HTMLElement>(
        '[data-testid="toolBar"],[data-testid="toolbar"]',
      )
    )
  }

  for (
    let el = editor.parentElement;
    el && el !== document.body;
    el = el.parentElement
  ) {
    if (el.querySelectorAll(EDITORS).length !== 1) {
      break
    }

    const toolbar = el.querySelector<HTMLElement>(
      '[data-testid="toolBar"],[data-testid="toolbar"]',
    )

    if (toolbar) {
      return toolbar
    }

    const submit = el.querySelector(
      '[data-testid="tweetButtonInline"],[data-testid="tweetButton"]',
    )

    if (submit?.parentElement) {
      return submit.parentElement
    }
  }

  return editor.parentElement?.parentElement
}
