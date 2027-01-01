/**
 * Remote destinations available in both settings and the worker.
 */
export const SYNC_PROVIDERS = {
  /**
   * Private repository on GitHub.
   */
  github: 'github',
  /**
   * User-managed HTTPS collection.
   */
  webdav: 'webdav',
} as const
