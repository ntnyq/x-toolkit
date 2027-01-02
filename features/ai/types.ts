import type { useAssistantGeneration } from './composables/useAssistantGeneration'
import type { ReadingMode } from './constants/modes'
import type { readContext as readPostContext } from './utils/editor'
import type { observeEditors } from './utils/editor'
import type {
  createPreferences,
  createProvider,
  createSettings,
  createUsage,
} from './utils/model'

/**
 * Non-secret provider configuration used to select a model.
 */
export type Provider = ReturnType<typeof createProvider>

/**
 * Account-specific defaults and per-editor overrides.
 */
export type Preferences = ReturnType<typeof createPreferences>

/**
 * Public settings shared with isolated extension scripts.
 */
export type Settings = ReturnType<typeof createSettings>

/**
 * Visible source text and its original language.
 */
export type Post = { id: string; language: string; text: string }

/**
 * Credentials stay separate from settings shared with content scripts.
 */
export type Credentials = {
  /**
   * Serialized provider-specific HTTP headers.
   */
  headers: string
  /**
   * Provider token, empty when key storage is disabled.
   */
  key: string
  /**
   * Serialized generation parameters for this provider.
   */
  params: string
  /**
   * Service endpoint to which these credentials belong.
   */
  url: string
}

/**
 * Browser selection stored as text boundaries, independent of recycled spans.
 */
export type Excerpt = {
  /**
   * Draft preceding the selected text.
   */
  prefix: string
  /**
   * Remaining draft after the selection.
   */
  suffix: string
  /**
   * Selected text as it was before generation.
   */
  text: string
}

/**
 * Composer actions and availability exposed to the post action bar.
 */
export type EditorController = ReturnType<typeof observeEditors>

/**
 * Usage counters shared by the background service and settings page.
 */
export type AiUsage = ReturnType<typeof createUsage>

/**
 * A mounted instance owns exactly one public composer.
 */
export interface AssistantProps {
  /**
   * X's editable surface, excluding attachments and controls.
   */
  editor: HTMLElement
  /**
   * Active X account handle.
   */
  handle: string
  /**
   * Saved non-secret configuration.
   */
  settings: Settings
  /**
   * Task requested by the post bar before any generation.
   * @default ASSISTANT_MODES.translate for read-only posts
   */
  initialMode?: ReadingMode
  /**
   * Menu actions cannot write into the underlying post.
   */
  readOnly?: boolean
  /**
   * Persist only explicit default changes without remounting open composers.
   */
  persistDefaults: (value: Settings, revision: string) => Promise<boolean>
  /**
   * Refresh original post information when opening the panel.
   */
  readContext: () => ReturnType<typeof readPostContext>
  /**
   * Remove a read-only panel when dismissed.
   */
  onClose?: () => void
}

/**
 * Reactive state shared by assistant shortcuts and editor operations.
 */
export type AssistantGeneration = ReturnType<typeof useAssistantGeneration>
