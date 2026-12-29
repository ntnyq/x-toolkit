import { EDITORS, findToolbar } from '~/utils/ui/composer'
import type { Target } from '../types'

/**
 * Native media, poll and video controls are incompatible with single-image insertion.
 */
const MEDIA =
  '[data-testid="attachments"],[data-testid="removeMedia"],[data-testid="mediaPreview"],img[src^="blob:"],video[src^="blob:"]'

/**
 * Resolve the nearest unambiguous file control without leaving the active composer.
 * @param editor - Exact editor associated with the clicked toolbar.
 */
export function findTarget(editor: HTMLElement) {
  const dialog = editor.closest('[role="dialog"]')
  const row = editor.closest<HTMLElement>('[data-compose-post-id]')
  const toolbar = findToolbar(editor)

  if (
    !editor.isConnected
    || !editor.matches(EDITORS)
    || !toolbar
    || !editor.getClientRects().length
    || (!dialog && document.querySelector('[role="dialog"]'))
  ) {
    return
  }

  for (
    let box = editor.parentElement;
    box && box !== document.body;
    box = box.parentElement
  ) {
    if (box.querySelectorAll(EDITORS).length !== 1) {
      return
    }

    const inputs = box.querySelectorAll<HTMLInputElement>('input[type="file"]')

    if (inputs.length) {
      const input = inputs[0]

      if (
        inputs.length !== 1
        || !input
        || input.disabled
        || !input.accept.includes('image/')
        || input.closest('[role="dialog"]') !== dialog
        || (input.closest('[data-compose-post-id]')
          && input.closest('[data-compose-post-id]') !== row)
      ) {
        return
      }

      const scope = row?.contains(box) ? row : box

      return {
        editor,
        scope,
        input,
        row,
        dialog,
        toolbar,
        column: editor.closest('[data-testid="primaryColumn"]'),
        description: editor.getAttribute('aria-describedby'),
        rowId: row?.dataset['composePostId'],
        path: location.href,
      }
    }

    if (box.matches('[data-composer]') || box === dialog) {
      break
    }
  }
}

/**
 * Limit container replacement to the same uniquely identified Home editor.
 * @param target - Original composer captured before the library opened.
 */
export function isSameHomeEditor(target: Target) {
  const { column, editor, description } = target

  return Boolean(
    location.pathname === '/home'
    && location.href === target.path
    && !target.row
    && !target.dialog
    && editor.isConnected
    && !editor.closest('[role="dialog"],[data-compose-post-id]')
    && description
    && editor.getAttribute('aria-describedby') === description
    && column?.contains(editor)
    && column.querySelectorAll(EDITORS).length === 1
    && column.querySelectorAll('input[type="file"]').length === 1,
  )
}

/**
 * Validate the original draft independently of replaceable React controls.
 * @param target - Binding captured before the picker took focus.
 * @param resumed - Allow detached controls to be replaced after returning to X or committing typed input.
 * @returns The current controls only when the original composer still owns them.
 */
export function resolveAttachmentTarget(target: Target, resumed = false) {
  const next = findTarget(target.editor)

  if (
    !next
    || (next.scope !== target.scope
      && (!resumed || target.scope.isConnected || !isSameHomeEditor(target)))
    || (target.description && next.description !== target.description)
    || next.row !== target.row
    || next.rowId !== target.rowId
    || next.dialog !== target.dialog
    || next.path !== target.path
    || target.input.files?.length
    || next.input.files?.length
    || next.scope.querySelector(`${MEDIA}, [data-testid="poll"]`)
  ) {
    return
  }

  // Never switch to a competing live control, even in the same draft.
  if (
    (next.toolbar !== target.toolbar
      && (!resumed || target.toolbar.isConnected))
    || (next.input !== target.input && (!resumed || target.input.isConnected))
  ) {
    return
  }

  return next
}

/**
 * Preserve both native textarea offsets and contenteditable selection direction.
 * @param editor - Original draft element.
 */
export function captureFocus(editor: HTMLElement) {
  const selection = window.getSelection()
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  const start = selection?.anchorOffset ?? 0
  const end = selection?.focusOffset ?? 0
  const offsets =
    editor instanceof HTMLTextAreaElement
      ? ([
          editor.selectionStart,
          editor.selectionEnd,
          editor.selectionDirection,
        ] as const)
      : undefined

  return () => {
    if (
      !editor.isConnected
      || (!editor.closest('[role="dialog"]')
        && document.querySelector('[role="dialog"]'))
    ) {
      return
    }

    editor.focus({ preventScroll: true })

    if (offsets && editor instanceof HTMLTextAreaElement) {
      editor.setSelectionRange(...offsets)
    } else if (
      anchor
      && focus
      && editor.contains(anchor)
      && editor.contains(focus)
    ) {
      // React may have shortened the text while preserving the nodes.
      try {
        selection?.setBaseAndExtent(anchor, start, focus, end)
      } catch {}
    }
  }
}

/**
 * Dispatch once and count only a new preview in the bound scope.
 * @param target - Validated original file control.
 * @param file - Local original chosen by the user.
 * @param signal - Cancel observation on navigation or toolbar teardown.
 * @returns Undefined when blocked, otherwise a separate preview confirmation promise.
 */
export function attach(target: Target, file: File, signal: AbortSignal) {
  if (signal.aborted || !resolveAttachmentTarget(target)) {
    return
  }

  const { input, editor, scope } = target

  // Do not pass an animation to a static-only native upload control.
  if (
    file.type === 'image/gif'
    && !input.accept
      .toLowerCase()
      .split(',')
      .some(value => ['image/*', 'image/gif', '.gif'].includes(value.trim()))
  ) {
    return
  }

  const transfer = new DataTransfer()

  transfer.items.add(file)
  input.files = transfer.files

  if (input.files?.[0]?.name !== file.name) {
    return
  }

  for (const type of ['input', 'change']) {
    input.dispatchEvent(new Event(type, { bubbles: true }))
  }

  return new Promise<'confirmed' | 'unknown'>(resolve => {
    const observer = new MutationObserver(check)
    // Allow six seconds for a local preview, never retry an uncertain upload.
    const timer = setTimeout(cancel, 6000)

    function finish(result: 'confirmed' | 'unknown') {
      clearTimeout(timer)
      observer.disconnect()
      signal.removeEventListener('abort', cancel)
      resolve(result)
    }

    function cancel() {
      finish('unknown')
    }

    function check() {
      if (
        signal.aborted
        || !scope.isConnected
        || !scope.contains(editor)
        || target.path !== location.href
        || editor.closest('[role="dialog"]') !== target.dialog
        || editor.closest('[data-compose-post-id]') !== target.row
        || target.row?.dataset['composePostId'] !== target.rowId
        || scope.querySelector('[role="alert"]')
      ) {
        cancel()
      } else if (scope.querySelector(MEDIA)) {
        finish('confirmed')
      }
    }

    signal.addEventListener('abort', cancel, { once: true })
    observer.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-testid'],
    })
    check()
  })
}
