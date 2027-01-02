import { ASSISTANT_MODES } from '../constants/modes'
import { buildDraft, findExcerptRange, readDraft, replaceDraft } from './draft'
import type { AssistantGeneration, AssistantProps } from '../types'

/**
 * Replace only the target editor, retaining undo text even on failure.
 * @param props - Mounted editor and current post context.
 * @param generation - Candidate selection and undo state.
 * @param restore - Restore the initial draft instead of the current result.
 */
export function applyAssistantEdit(
  props: AssistantProps,
  generation: AssistantGeneration,
  restore = false,
) {
  const {
    original,
    current,
    isComposing,
    pending,
    mode,
    batch,
    getTargetKey,
    status,
    applied,
    replacement,
    version,
    index,
    draft,
    fragment,
    appliedFragment,
  } = generation
  const value = restore ? original.value : current.value?.text

  if (
    !value
    || isComposing.value
    || pending.value
    || props.readOnly
    || mode.value !== ASSISTANT_MODES.rewrite
    || batch.value?.mode !== ASSISTANT_MODES.rewrite
  ) {
    return
  }

  const before = readDraft(props.editor)
  const part = restore ? undefined : batch.value?.selection

  if (batch.value.targetId !== getTargetKey(props.readContext())) {
    status.value = 'changed'

    return
  }

  // Never turn a stale selection into a whole-post edit.
  const range = part ? findExcerptRange(props.editor, part) : undefined

  if (part && !range) {
    status.value = 'changed'

    return
  }

  if (restore && before !== applied.value) {
    status.value = 'changed'

    return
  }

  if (
    !restore
    && before !== batch.value.source
    && before !== applied.value
    && (replacement.value?.draft !== before
      || replacement.value.version !== version.value
      || replacement.value.index !== index.value)
  ) {
    replacement.value = {
      draft: before,
      version: version.value,
      index: index.value,
    }
    status.value = 'confirmReplace'

    return
  }

  replacement.value = undefined
  const expected = buildDraft(value, part)

  if (
    !replaceDraft(props.editor, value, range)
    || readDraft(props.editor) !== expected
  ) {
    status.value = 'failed'

    return
  }

  draft.value = expected

  if (restore) {
    fragment.value = appliedFragment.value
    appliedFragment.value = undefined
    original.value = ''
    applied.value = ''
  } else {
    // Keep the first source across repeated refinements of the same selection.
    if (
      before !== applied.value
      || part?.prefix !== appliedFragment.value?.prefix
      || part?.suffix !== appliedFragment.value?.suffix
    ) {
      original.value = before
      appliedFragment.value = part && {
        ...part,
        text: before.slice(
          part.prefix.length,
          before.length - part.suffix.length,
        ),
      }
    }

    applied.value = expected
    fragment.value = undefined
  }

  status.value = ''
  // React can roll back a rejected native edit on the following frame.
  requestAnimationFrame(() => {
    if (
      props.editor.isConnected
      && draft.value === expected
      && readDraft(props.editor) !== expected
    ) {
      draft.value = readDraft(props.editor)
      status.value = 'failed'
    }
  })
}
