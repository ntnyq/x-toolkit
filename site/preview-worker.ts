import nuxt from './.output/server/index.mjs'

/**
 * Cloudflare bindings used by the preview worker.
 */
interface PreviewEnv {
  /**
   * Static assets from the Nuxt public output directory.
   */
  ASSETS: { fetch: (request: Request) => Promise<Response> }
}

/**
 * Keep Nitro's handlers while serving demo videos from Cloudflare Static Assets.
 */
export default {
  ...nuxt,
  /**
   * Serve single byte ranges for the small bundled demos so browsers can seek.
   * @param request - Incoming preview request.
   * @param env - Cloudflare bindings including static assets.
   * @param context - Worker execution context passed to Nitro.
   * @returns Partial video, complete asset or Nuxt response.
   */
  async fetch(
    request: Request,
    env: PreviewEnv,
    context: unknown,
  ): Promise<Response> {
    if (
      !/^\/screenshots\/[^/]+\/demo\.mp4$/u.test(new URL(request.url).pathname)
    ) {
      return nuxt.fetch(request, env, context)
    }

    const asset = await env.ASSETS.fetch(request)

    if (asset.status !== 200) {
      return asset
    }

    const headers = new Headers(asset.headers)

    headers.set('Accept-Ranges', 'bytes')
    const range = /^bytes=(\d*)-(\d*)$/iu.exec(
      request.headers.get('Range') ?? '',
    )
    const validator = request.headers.get('If-Range')

    // Send the full asset when the cached version differs or the range is unsupported.
    if (
      request.method !== 'GET'
      || !range
      || (!range[1] && !range[2])
      || (validator && validator !== headers.get('ETag'))
    ) {
      return new Response(asset.body, { headers })
    }

    // Static Assets returns the entire MP4 even for a single byte range.
    const data = await asset.arrayBuffer()
    const size = data.byteLength
    // A missing start requests the last N bytes. HTTP range endpoints are inclusive.
    const start = range[1]
      ? Number(range[1])
      : Math.max(0, size - Number(range[2]))
    const end =
      range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1

    if (start > end) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}` },
      })
    }

    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
    headers.set('Content-Length', String(end - start + 1))

    return new Response(data.slice(start, end + 1), { headers, status: 206 })
  },
}
