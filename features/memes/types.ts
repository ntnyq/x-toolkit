import type { findTarget } from './utils/attachment'
import type { storeImage } from './utils/images'
import type { readShortcut } from './utils/shortcut'

/**
 * Searchable fields are independent of both binary stores.
 */
export interface Meme {
  /**
   * Original and thumbnail bytes combined.
   */
  bytes: number
  /**
   * Import time in milliseconds.
   */
  created: number
  /**
   * Memberships in the ordered local directory.
   */
  groups: string[]
  /**
   * SHA-256 of the unchanged original, also the primary key.
   */
  hash: string
  /**
   * Decoded original height in pixels.
   */
  height: number
  /**
   * User-facing title.
   */
  name: string
  /**
   * Show before unpinned matches of the same rank.
   */
  pinned: boolean
  /**
   * Search keywords.
   */
  tags: string[]
  /**
   * Normalized terms generated only on writes.
   */
  terms: string[]
  /**
   * Decoded original width in pixels.
   */
  width: number
  /**
   * Alternative search names supplied in settings.
   */
  aliases?: string[]
  /**
   * Frame count verified from original GIF bytes, absent on other formats.
   */
  gifFrames?: number
  /**
   * Last confirmed attachment preview in epoch milliseconds.
   */
  lastUsed?: number
  /**
   * Source post for a photo collected on X. Local files omit this field.
   */
  postId?: string
  /**
   * Number of confirmed previews, independent of publication.
   */
  uses?: number
}

/**
 * A verified original and its locally rebuilt preview and index.
 */
export interface LibraryImage {
  /**
   * Searchable metadata keyed by the original image digest.
   */
  item: Meme
  /**
   * Original bytes retained for attachments and backup.
   */
  original: Blob
  /**
   * Locally generated preview used by the grid and picker.
   */
  thumbnail: Blob
}

/**
 * A single atomic snapshot for the small developer sample.
 */
export interface Pack {
  /**
   * Verified files kept separate from personal backups.
   */
  images: LibraryImage[]
  /**
   * Installed revision.
   */
  version: number
}

/**
 * A snapshot is valid only for one editor and its original React controls.
 */
export type Target = NonNullable<ReturnType<typeof findTarget>>

/**
 * A draft snapshot valid only until another edit or selection change.
 */
export type Shortcut = NonNullable<ReturnType<typeof readShortcut>>

/**
 * Result of storing one local image, before the caller handles storage errors.
 */
export type MemeSaveResult = Awaited<ReturnType<typeof storeImage>>
