/**
 * Bound each result page and request thumbnails separately.
 */
export const PAGE_SIZE = 12

/**
 * Bound compressed input and decoded pixels independently.
 */
export const MAX_BYTES = 10 * 1024 * 1024

/**
 * Meme library requests shared by extension pages and the background router.
 */
export const MEME_MESSAGES = {
  /**
   * Open the editor for a saved photo.
   */
  edit: 'edit-meme',
  /**
   * Resume a save after image access is granted.
   */
  grant: 'grant-meme',
  /**
   * Import a user-selected local image from the isolated picker.
   */
  import: 'import-meme',
  /**
   * Search one page of the local library.
   */
  list: 'list-memes',
  /**
   * Open library settings.
   */
  manage: 'manage-memes',
  /**
   * Read a thumbnail or the original image.
   */
  read: 'read-meme',
  /**
   * Save a captured photo to the local library.
   */
  save: 'save-meme',
  /**
   * Record use of a selected image.
   */
  used: 'used-meme',
} as const
