import { isArray } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import {
  DownloadBatchResponseSchema,
  DownloadBatchResultSchema,
  DownloadResponseSchema,
} from '~/schemas/download/response'
import type { Arrayable } from '@ntnyq/utils'
import type { DownloadRequest } from './types'

type Outcome =
  | { status: 'queued' | 'duplicate' }
  | { status: 'failed'; error?: string }

type DownloadResponse = v.InferOutput<typeof DownloadResponseSchema>

function getRequestKey({
  postId,
  mediaIndex,
}: Pick<DownloadRequest, 'postId' | 'mediaIndex'>) {
  return `${postId}:${mediaIndex}`
}

function classify(result?: DownloadResponse): Outcome {
  if (!result) {
    return {
      status: 'failed',
    }
  }

  if (!result.ok) {
    return result.error === 'duplicateDownload'
      ? { status: 'duplicate' }
      : { status: 'failed', error: result.error }
  }

  return {
    status: 'queued',
  }
}

/**
 * Keep the single and batch wire formats distinct, including one-item batches.
 */
export async function sendSubmission(
  input: Arrayable<DownloadRequest>,
  force: boolean,
) {
  if (!isArray(input)) {
    const result: unknown = await browser.runtime.sendMessage({
      ...input,
      force,
    })

    const parsed = v.safeParse(DownloadResponseSchema, result)

    return {
      ok: true,
      results: [
        {
          request: input,
          ...classify(parsed.success ? parsed.output : undefined),
        },
      ],
    } as const
  }

  const response: unknown = await browser.runtime.sendMessage({
    type: 'download-videos',
    requests: input,
    force,
  })

  const parsed = v.safeParse(DownloadBatchResponseSchema, response)

  if (!parsed.success) {
    return {
      ok: false,
      error: undefined,
    } as const
  }

  if (!parsed.output.ok) {
    return parsed.output
  }

  // Bound stored results to submitted pairs while checking all replies for duplicates.
  const requested = new Set(input.map(getRequestKey))
  const results = new Map<string, DownloadResponse | undefined>()

  for (const item of parsed.output.results) {
    const entry = v.safeParse(DownloadBatchResultSchema, item)

    if (!entry.success) {
      continue
    }

    const key = getRequestKey(entry.output)

    if (requested.has(key)) {
      results.set(key, results.has(key) ? undefined : entry.output.result)
    }
  }

  return {
    ok: true,
    results: input.map(request => ({
      request,
      ...classify(results.get(getRequestKey(request))),
    })),
  } as const
}
