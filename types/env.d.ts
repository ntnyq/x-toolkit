/// <reference types="vite/client" />

import 'wxt/browser'

declare module 'wxt/browser' {
  /**
   * WXT emits the shared content stylesheet after generating public paths.
   */
  interface WxtRuntime {
    /**
     * Resolve the browser-assigned URL for closed shadow roots.
     * @param path - Stylesheet exposed by the content entrypoint.
     * @returns Extension URL including the dynamic resource origin on Chrome.
     */
    getURL(path: '/content-scripts/content.css'): string
  }
}
