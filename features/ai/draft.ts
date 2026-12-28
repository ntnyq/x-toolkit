import twitterText from 'twitter-text'

/**
 * Standard X post budget when the composer exposes no explicit limit.
 */
export const POST_LIMIT = 280

/**
 * Browser selection stored as text boundaries, independent of recycled spans.
 */
export type Excerpt = {
  /**
   * Draft preceding the selected text.
   */
  prefix: string
  /**
   * Selected text as it was before generation.
   */
  text: string
  /**
   * Remaining draft after the selection.
   */
  suffix: string
}

/**
 * X counts URLs and emoji sequences independently of UTF-16 length.
 * @param value - Complete draft or fixed surrounding text.
 */
export function getWeight(value: string) {
  return twitterText.parseTweet(value).weightedLength
}

/**
 * Resolve the native limit before falling back to the standard post budget.
 * @param editor - Native X editor.
 */
export function getPostLimit(editor: HTMLElement) {
  const limit = Number(
    editor.getAttribute('maxlength') || editor.dataset['maxLength'],
  )

  return Number.isSafeInteger(limit) && limit > 0 ? limit : POST_LIMIT
}

/**
 * X's redesigned public composer uses a controlled native textarea.
 * @param editor - Public editing surface.
 */
export function isTextArea(editor: HTMLElement): editor is HTMLTextAreaElement {
  return editor.tagName === 'TEXTAREA'
}

/**
 * Capture Draft.js block breaks along with node offsets.
 * @param editor - Native X composer, excluding sibling attachments.
 */
function getBlocks(editor: HTMLElement) {
  const blocks = [
    ...editor.querySelectorAll<HTMLElement>('[data-block="true"]'),
  ]

  if (blocks.length) {
    return blocks
  }

  const lines = [...editor.children].filter(child => child.matches('div,p'))

  return lines.length && lines.length === editor.childNodes.length
    ? lines
    : [editor]
}

/**
 * Preserve line breaks on drafts pasted as separate blocks.
 * @param editor - Current composer.
 */
export function readDraft(editor: HTMLElement) {
  if (isTextArea(editor)) {
    return editor.value
  }

  return getBlocks(editor)
    .map(node => node.textContent || '')
    .join('\n')
}

/**
 * Convert a live selection to plain text so repeated adjustments can reselect it.
 * @param editor - Composer containing both endpoints.
 * @param range - Non-collapsed native selection.
 */
export function readExcerpt(editor: HTMLElement, range?: Range) {
  if (isTextArea(editor)) {
    const { selectionStart: start, selectionEnd: end, value } = editor

    if (end <= start) {
      return
    }

    return {
      prefix: value.slice(0, start),
      text: value.slice(start, end),
      suffix: value.slice(end),
    }
  }

  if (!range) {
    return
  }

  const blocks = getBlocks(editor)

  function getOffset(container: Node, offset: number) {
    let base = 0

    for (const block of blocks) {
      if (block.contains(container)) {
        const before = document.createRange()

        before.selectNodeContents(block)
        before.setEnd(container, offset)

        return base + before.toString().length
      }

      base += (block.textContent?.length ?? 0) + 1
    }

    if (container === editor) {
      return blocks
        .filter(b =>
          [...editor.childNodes]
            .slice(0, offset)
            .some(node => node.contains(b)),
        )
        .reduce((n, b) => n + (b.textContent?.length ?? 0) + 1, 0)
    }
  }

  const start = getOffset(range.startContainer, range.startOffset)
  const end = getOffset(range.endContainer, range.endOffset)

  if (start === undefined || end === undefined || end <= start) {
    return
  }

  const source = readDraft(editor)

  return {
    prefix: source.slice(0, start),
    text: source.slice(start, end),
    suffix: source.slice(end),
  }
}

/**
 * Locate a previously selected fragment after X rerenders the contenteditable.
 * @param editor - Original editor instance.
 * @param excerpt - Original surrounding text. Changed boundaries reject the edit.
 */
export function findExcerptRange(editor: HTMLElement, excerpt: Excerpt) {
  const draft = readDraft(editor)
  const { prefix, suffix } = excerpt

  if (
    !draft.startsWith(prefix)
    || !draft.endsWith(suffix)
    || draft.length <= prefix.length + suffix.length
  ) {
    return
  }

  if (isTextArea(editor)) {
    return {
      start: prefix.length,
      end: draft.length - suffix.length,
    }
  }

  const range = document.createRange()
  let base = 0
  let started = false

  for (const block of getBlocks(editor)) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()

    while (node) {
      const end = base + (node.textContent?.length ?? 0)

      if (!started && prefix.length <= end) {
        range.setStart(node, prefix.length - base)
        started = true
      }

      if (started && draft.length - suffix.length <= end) {
        range.setEnd(node, draft.length - suffix.length - base)

        return range
      }

      base = end
      node = walker.nextNode()
    }

    base++
  }
}

/**
 * Include surrounding text in the displayed count and quick-mode decision.
 * @param value - Proposed replacement only.
 * @param excerpt - Omitted for whole-draft rewrites.
 */
export function buildDraft(value: string, excerpt?: Excerpt) {
  return excerpt ? excerpt.prefix + value + excerpt.suffix : value
}
