import type { buildShareLinks } from './utils'

/**
 * A single post's clipboard options, shared by the X menu and extension pages.
 */
export type ShareLinks = NonNullable<ReturnType<typeof buildShareLinks>>
