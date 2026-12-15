import { isArray, isNumber, isString } from '@ntnyq/utils'
import { browser } from '#imports'
import { isRecord } from '~/utils/isRecord'
import type { DownloadRequest } from './types'

type Outcome =
  | { status: 'queued' | 'gif' | 'image' | 'duplicate' }
  | { status: 'failed'; error?: string }

function classify(request: DownloadRequest, result: unknown): Outcome {
  if (isRecord(result)) {
    if (result['ok'] === false && isString(result['error'])) {
      return result['error'] === 'duplicateDownload'
        ? { status: 'duplicate' }
        : { status: 'failed', error: result['error'] }
    }

    if (result['ok'] === true) {
      const conversion = result['conversion']

      if (request.type === 'download-image') {
        if (conversion === 'image') {
          return {
            status: 'image',
          }
        }
      } else if (conversion === 'gif' && request.kind === 'animated_gif') {
        return {
          status: 'gif',
        }
      } else if (
        conversion === undefined
        && Number.isSafeInteger(result['downloadId'])
      ) {
        return {
          status: 'queued',
        }
      }
    }
  }

  return {
    status: 'failed',
  }
}

/**
 * Keep the single and batch wire formats distinct, including one-item batches.
 */
export async function sendSubmission(
  input: DownloadRequest | DownloadRequest[],
  force: boolean,
) {
  if (!isArray(input)) {
    const result: unknown = await browser.runtime.sendMessage({
      ...input,
      force,
    })

    return {
      ok: true,
      results: [{ request: input, ...classify(input, result) }],
    } as const
  }

  const response: unknown = await browser.runtime.sendMessage({
    type: 'download-videos',
    requests: input,
    force,
  })

  if (
    !isRecord(response)
    || response['ok'] !== true
    || !isArray(response['results'])
  ) {
    return {
      ok: false,
      error: isRecord(response) ? response['error'] : undefined,
    } as const
  }

  // Omitted or repeated pairs must not shift results onto another request.
  const results = new Map<string, unknown>()

  for (const item of response['results']) {
    if (
      !isRecord(item)
      || !isString(item['postId'])
      || !isNumber(item['mediaIndex'])
    ) {
      continue
    }

    const key = `${item['postId']}:${item['mediaIndex']}`

    results.set(key, results.has(key) ? undefined : item['result'])
  }

  return {
    ok: true,
    results: input.map(request => ({
      request,
      ...classify(
        request,
        results.get(`${request.postId}:${request.mediaIndex}`),
      ),
    })),
  } as const
}
