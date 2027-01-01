import type * as v from 'valibot'
import type { SurfaceMode } from '~/constants/theme'
import type { ReadingMode } from '~/features/ai/constants/modes'
import type { MediaView } from '~/features/media-selection/constants'
import type { PlayerActions } from '~/features/player'
import type { ShareLinks } from '~/features/sharing'
import type { MediaPost } from '~/types/video'
import type { ConfigSchema, previewBackup } from './utils/backup'
import type { CommandChangeSchema } from './utils/changes'
import type { getCommandPalette } from './utils/commands'
import type { getCommandScope } from './utils/frequency'

/**
 * Operation validated by the background command writer.
 */
export type CommandChange = v.InferOutput<typeof CommandChangeSchema>

/**
 * Only the fixed categories returned by the resolver can enter a count key.
 */
export type CommandScope = ReturnType<typeof getCommandScope>

/**
 * Actions bound to one verified detail or focused timeline post.
 */
interface CurrentPost {
  /**
   * Canonical links generated from the outer post permalink.
   */
  links: ShareLinks
  /**
   * The user explicitly focused a timeline post before opening the palette.
   */
  focused?: boolean
  /**
   * Absent if the current account cannot change read status.
   */
  isRead?: boolean
  /**
   * Captured media belonging to this post alone.
   */
  media?: MediaPost
  /**
   * Best available main text without the quoted post.
   */
  text?: string
  /**
   * Open the existing post card editor.
   */
  card: (event: Event) => void
  /**
   * Change the read status after rechecking the article.
   */
  toggleRead: (event: Event) => Promise<void>
  /**
   * Open a configured AI action with a trusted activation.
   */
  assistant?: (event: Event, mode: ReadingMode) => void
  /**
   * Present only for a readable thread or long post.
   */
  reader?: (event: Event) => void
}

/**
 * Available actions for one page and viewer.
 */
export interface CommandContext {
  /**
   * Whether notes may resolve a signed-in profile.
   */
  canEditNote: boolean
  /**
   * Count of captured media items on this page.
   */
  count: number
  /**
   * Whether history is enabled for the active viewer.
   */
  hasHistory: boolean
  /**
   * Ad review availability follows the same master and observation switches as settings.
   */
  ads?: { canReview: boolean; reviewing: boolean }
  /**
   * Local extension surface mode, independent of the site's own appearance.
   */
  appearance?: { mode: SurfaceMode; save: (mode: SurfaceMode) => Promise<void> }
  /**
   * Verified viewer for selecting the local bookmark account.
   */
  bookmarkViewer?: string
  /**
   * Master switch for configured cleanup rules.
   */
  cleanup?: { enabled: boolean; toggle: () => Promise<void> }
  /**
   * Recording state of the verified viewer.
   */
  historyPaused?: boolean
  /**
   * Account eligible for pausing history.
   */
  historyViewer?: string
  /**
   * Actions for the player selected before opening the palette.
   */
  player?: PlayerActions
  /**
   * Main detail post or the outer post with keyboard focus on a timeline.
   */
  post?: CurrentPost
  /**
   * Current profile handle, excluding post and timeline routes.
   */
  profile?: string
  /**
   * Current page reply filter with at least one match.
   */
  replies?: { count: number; revealed: boolean; toggle: () => void }
  /**
   * Open media or filter the download history by an exact author.
   */
  openMedia: (view?: MediaView, author?: string) => void
  /**
   * Submit media through the existing quick download queue.
   */
  download?: () => Promise<boolean | undefined>
  /**
   * Hand focus to a newly opened editor or reader.
   */
  releaseFocus?: () => void
  /**
   * Public reply editor bound to this account.
   */
  reply?: () => void
  /**
   * Eligible posts in the verified account and current reading surface.
   */
  reading?: {
    count: number
    revealed: boolean
    mark: () => Promise<void>
    toggle: () => void
  }
}

/**
 * Portable command configuration, excluding history and usage counters.
 */
export type CommandConfig = v.InferOutput<typeof ConfigSchema>

/**
 * Snapshot shared by the import review and the guarded storage write.
 */
export type CommandBackupPreview = ReturnType<typeof previewBackup>

/**
 * Full search snapshot shared by rendering and command validation.
 */
export type PaletteResult = ReturnType<typeof getCommandPalette>
