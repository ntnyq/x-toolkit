/**
 * Nitro emits the Cloudflare module during the preview build without types.
 */
declare module '*/.output/server/index.mjs' {
  /**
   * Delegate requests outside the demo video routes to Nitro.
   */
  const nuxt: {
    fetch: (
      request: Request,
      env: unknown,
      context: unknown,
    ) => Promise<Response>
  }

  export default nuxt
}
