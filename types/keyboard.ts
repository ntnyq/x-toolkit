/**
 * Keyboard fields consumed by the binding matcher.
 */
export type KeyInput = Pick<
  KeyboardEvent,
  | 'altKey'
  | 'code'
  | 'ctrlKey'
  | 'defaultPrevented'
  | 'isComposing'
  | 'key'
  | 'metaKey'
  | 'shiftKey'
>
