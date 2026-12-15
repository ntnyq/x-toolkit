/**
 * Buffer a source for local saving or conversion with a hard byte limit,
 * including streamed responses without a Content-Length header.
 */
export async function readBoundedBlob(
  response: Response,
  mimeType: string,
  maxBytes: number,
) {
  if (
    !response.ok
    || !response.body
    || Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel()

    throw new Error('Invalid media response')
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let receivedBytes = 0

  while (true) {
    const { done, value } = await reader.read()

    if (done) {
      if (!receivedBytes) {
        throw new Error('Empty media response')
      }

      return new Blob(chunks, { type: mimeType })
    }

    receivedBytes += value.byteLength

    if (receivedBytes > maxBytes) {
      await reader.cancel()

      throw new Error('Media exceeds the size limit')
    }

    chunks.push(value)
  }
}
