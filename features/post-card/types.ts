import type { CardSource } from '~/entrypoints/content/postCard'
import type { createSettings } from './utils/layout'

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
