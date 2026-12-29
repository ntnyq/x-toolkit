import type { DownloadState } from '~/features/downloads'

/**
 * Queue associations survive library closure and never contain source URLs.
 */
export type Link = {
  filename: string
  id: number
  index: number
  key: string
  postId: string
  startedAt: number
  state: DownloadState
}

/**
 * A saved receipt plus transient queue information for open library pages.
 */
export type MediaLink = Link & {
  /**
   * The image task is waiting for access to pbs.twimg.com.
   */
  needsImagePermission?: boolean
}
