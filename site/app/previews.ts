/**
 * Panel choices in display order.
 */
export const DEMO_MODES = ['quality', 'batch', 'layout'] as const
/**
 * Alternative treatments for posts that have already been read.
 */
export const READ_STYLES = ['dim', 'collapse'] as const

/**
 * Screenshot names match the shared assets and the localized feature labels.
 */
export const GALLERY_SCREENSHOTS = [
  ['batch', 'tools.batch.title'],
  ['downloads', 'tools.quality.title'],
  ['player', 'tools.player.title'],
  ['reading', 'tools.reading.title'],
  ['history', 'tools.browsingHistory.title'],
  ['archives', 'tools.archives.title'],
  ['cleanup', 'tools.cleanup.title'],
  ['appearance', 'gallery.appearance'],
  ['language', 'gallery.language'],
] as const

/**
 * Screenshot basename paired with its localized label key.
 */
export type GalleryScreenshot = (typeof GALLERY_SCREENSHOTS)[number]
