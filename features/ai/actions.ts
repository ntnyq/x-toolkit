import type { Post, Preferences } from './model'

/**
 * All bindings are scoped to one composer or its candidate list.
 */
export const COMMANDS = [
  'generate',
  'regenerate',
  'cancel',
  'previous',
  'next',
  'replace',
] as const

/**
 * Keyboard fields consumed by the binding matcher.
 */
type KeyInput = Pick<
  KeyboardEvent,
  | 'key'
  | 'code'
  | 'altKey'
  | 'shiftKey'
  | 'ctrlKey'
  | 'metaKey'
  | 'isComposing'
  | 'defaultPrevented'
>
/**
 * Use physical letter codes for Option combinations on international keyboards.
 * @param event - Keyboard event on the active editor.
 */
export function getBinding(event: KeyInput) {
  const key = /^(?:Key[A-Z]|Digit\d)$/.test(event.code)
    ? event.code.replace(/^(?:Key|Digit)/, '')
    : event.key

  return [event.altKey && 'Alt', event.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+')
}

/**
 * Resolve overrides while preserving the legacy Alt key preference.
 * @param prefs - Selected account preferences.
 * @param action - Command to display or match.
 */
export function getShortcut(
  prefs: Preferences,
  action: (typeof COMMANDS)[number],
) {
  const key =
    prefs.shortcut.length === 1 ? prefs.shortcut.toUpperCase() : prefs.shortcut

  return (
    prefs.bindings?.[action]
    || {
      generate: `Alt+${key}`,
      regenerate: `Alt+Shift+${key}`,
      cancel: 'Escape',
      previous: 'ArrowUp',
      next: 'ArrowDown',
      replace: 'Enter',
    }[action]
  )
}

/**
 * Never intercept native publish shortcuts, text input or IME composition.
 * @param event - Focused keyboard event.
 * @param prefs - Editor shortcut policy.
 */
export function findCommand(event: KeyInput, prefs: Preferences) {
  if (
    !prefs.shortcuts
    || event.ctrlKey
    || event.metaKey
    || event.isComposing
    || event.key === 'Process'
    || event.defaultPrevented
  ) {
    return
  }

  const binding = getBinding(event)

  return COMMANDS.find(action => getShortcut(prefs, action) === binding)
}

/**
 * Snapshot only explicitly selected text. Reading actions always omit drafts.
 * @param params - Current selection and task-specific post list.
 */
export function selectContext(params: ContextSelection) {
  const { chain, thread, mode, scope, selected, quoted } = params
  const reading = mode !== 'rewrite'
  const include = (index: number) =>
    scope === 'custom'
      ? selected.includes(index)
      : scope === 'conversation' || (scope === 'post' && index === 0)
  const direct = reading || include(0) ? chain[0] : undefined
  const ancestors = chain.filter((_, i) => i > 0 && include(i))

  return {
    input: reading ? '' : params.input,
    post: direct?.text || '',
    postLanguage: direct?.language || '',
    conversation:
      mode === 'summary'
        ? thread.filter(p => params.included.includes(p.id)).map(p => p.text)
        : reading
          ? []
          : ancestors.map(p => p.text),
    quotedPost: reading || scope !== 'input' ? quoted : '',
  }
}

/**
 * All fields supplied by the preview. No implicit fallback to cached text.
 */
type ContextSelection = {
  /**
   * Current task in the panel.
   */
  mode: string
  /**
   * Writing context preset.
   */
  scope: string
  /**
   * Draft or highlighted portion.
   */
  input: string
  /**
   * Direct post before visible parents.
   */
  chain: Post[]
  /**
   * Loaded posts in this conversation only.
   */
  thread: Post[]
  /**
   * Checked parent indices.
   */
  selected: number[]
  /**
   * Checked conversation IDs for a summary.
   */
  included: string[]
  /**
   * Explicitly included quotation.
   */
  quoted: string
}

/**
 * Convert short UI action identifiers into unambiguous model instructions.
 * @param task - Selected refinement.
 * @param custom - User's one-off instruction for the selected candidate.
 */
export function getRefinement(task: string, custom: string) {
  const actions: Record<string, string> = {
    brief: 'Shorten the previous draft to fit the available space.',
    natural: 'Make the phrasing more idiomatic and natural.',
    friendly: 'Make it friendlier and more polite.',
    casual: 'Make it more conversational and casual.',
    formal: 'Make it more formal.',
    humorous: 'Add light humor without changing the point.',
    tactful: 'Express the same position more tactfully.',
    literal: 'Stay closer to the original meaning and wording.',
    noEmoji: 'Remove all emoji.',
    noSlang: 'Avoid slang.',
    rephrase: 'Rephrase with different wording.',
    custom,
  }

  return actions[task] || ''
}

/**
 * Available annotation fields in result order.
 */
export const EXPLANATIONS = [
  'meaning',
  'tone',
  'idioms',
  'differences',
] as const
