/**
 * Opaque object stored by a provider, with its conditional write token.
 */
export interface RemoteFile {
  /**
   * Serialized authenticated ciphertext.
   */
  content: string
  /**
   * Provider version, such as a blob SHA or strong ETag.
   */
  revision: string
}

/**
 * WebDAV and hosted storage can implement the same conditional operations.
 */
export interface SyncProvider {
  /**
   * Stable account, container and path binding.
   */
  identity: string
  /**
   * Missing objects require a separate initialization decision.
   */
  read: () => Promise<RemoteFile | undefined>
  /**
   * Create only when absent, otherwise match the reviewed revision.
   */
  write: (content: string, revision?: string) => Promise<void>
}
