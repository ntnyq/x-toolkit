import type { Shortcut } from '../types'

/**
 * Recognize a standalone keyword immediately before the caret. Limit input
 * to 48 characters so the search message stays below 100 UTF-16 units.
 * @param prefix - Text from the current block up to the insertion point.
 */
export function matchShortcut(prefix: string) {
  return /(?:^|\s)([:：][\p{L}\p{N}][\p{L}\p{N}\p{M}_-]{0,47})$/u.exec(
    prefix,
  )?.[1]
}

/**
 * Capture only a collapsed caret at a token boundary. Text never leaves the
 * content script except for the keyword sent to the local library.
 * @param editor - Focused X draft.
 */
export function readShortcut(editor: HTMLElement) {
  if (!editor.isConnected || document.activeElement !== editor) {
    return
  }

  if (editor instanceof HTMLTextAreaElement) {
    const { selectionStart: end, selectionEnd, value } = editor
    const token = matchShortcut(value.slice(0, end))

    if (token && end === selectionEnd && !/^\S/u.test(value.slice(end))) {
      return {
        token,
        end,
        value,
        node: editor,
      }
    }

    return
  }

  const selection = window.getSelection()
  const node = selection?.anchorNode

  if (
    !selection?.isCollapsed
    || !(node instanceof Text)
    || !editor.contains(node)
    || node.parentElement?.closest('a')
  ) {
    return
  }

  const end = selection.anchorOffset
  const block = node.parentElement?.closest('[data-block="true"],p,div')
  const before = document.createRange()

  before.selectNodeContents(block && editor.contains(block) ? block : editor)
  const after = before.cloneRange()

  before.setEnd(node, end)
  after.setStart(node, end)
  const token = matchShortcut(before.toString())

  // Never select across a link, mention or other rich-text entity.
  if (token && end >= token.length && !/^\S/u.test(after.toString())) {
    return {
      token,
      end,
      value: editor.textContent,
      node,
    }
  }
}

/**
 * Recheck the original text and caret after asynchronous reads and uploads.
 * @param editor - Original editor.
 * @param saved - Shortcut captured on input.
 */
export function isCurrentShortcut(editor: HTMLElement, saved: Shortcut) {
  const current = readShortcut(editor)

  return (
    current?.node === saved.node
    && current.end === saved.end
    && current.token === saved.token
    && current.value === saved.value
  )
}

/**
 * Use one native undoable edit only after X confirms the attachment.
 * @param editor - Original editor.
 * @param saved - Unchanged token ending at the original caret.
 */
export function removeShortcut(editor: HTMLElement, saved: Shortcut) {
  if (!document.hasFocus() || !isCurrentShortcut(editor, saved)) {
    return
  }

  const { node, end, token } = saved
  const start = end - token.length

  if (node instanceof HTMLTextAreaElement) {
    node.setSelectionRange(start, end)
  } else {
    window.getSelection()?.setBaseAndExtent(node, start, node, end)
  }

  if (!document.execCommand('delete')) {
    if (node instanceof HTMLTextAreaElement) {
      node.setSelectionRange(end, end)
    } else {
      window.getSelection()?.collapse(node, end)
    }
  }
}
