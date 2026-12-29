import type { CardSource } from '~/entrypoints/content/postCard'
import type { createSettings, layoutCards } from './utils/layout'

/**
 * Main post with one optional direct quotation.
 */
export type CardPost = CardSource['current']

/**
 * Visible fields common to primary and quoted posts.
 */
export type Content = Omit<CardPost, 'id' | 'quote'>

/**
 * Decoded X artwork indexed by the source URL.
 */
export type Images = Map<string, ImageBitmap>

/**
 * All coordinates are in design pixels until rasterization.
 */
export type Settings = ReturnType<typeof createSettings>

/**
 * Page layout and rendering limits shared by preview and export.
 */
export type CardLayout = ReturnType<typeof layoutCards>
