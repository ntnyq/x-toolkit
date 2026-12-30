import { isArray } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  DownloadBatchResponseSchema,
  DownloadBatchResultSchema,
  DownloadResponseSchema,
} from '~/schemas/download/response'
import { SUBMISSION_RESULTS } from '../constants'
import type { Arrayable } from '@ntnyq/utils'
import type { DownloadRequest } from '../types'

/**
 * Per-item result distinguishing repeat confirmation from a failed request.
 */
type Outcome =
  | {
      status:
        | typeof SUBMISSION_RESULTS.queued
        | typeof SUBMISSION_RESULTS.duplicate
    }
  | { status: typeof SUBMISSION_RESULTS.failed; error?: string }

/**
 * Validated background reply for a single media item.
 */
type DownloadResponse = v.InferOutput<typeof DownloadResponseSchema>

/**
 * Matches batch replies to requests by post and one-based media position.
 *
 * @param request - Media position shared by a request and its reply.
 * @param request.postId - ID of the post containing the media.
 * @param request.mediaIndex - One-based position within the post.
 */
function getRequestKey({
  postId,
  mediaIndex,
}: Pick<DownloadRequest, 'postId' | 'mediaIndex'>) {
  return `${postId}:${mediaIndex}`
}

/**
 * Converts a reply into a UI outcome.
 *
 * @param result - Missing for invalid, absent or ambiguous replies.
 * @returns A duplicate prompt only for an explicit duplicateDownload error.
 */
function classify(result?: DownloadResponse): Outcome {
  if (!result) {
    return {
      status: SUBMISSION_RESULTS.failed,
    }
  }

  if (!result.ok) {
    return result.error === 'duplicateDownload'
      ? { status: SUBMISSION_RESULTS.duplicate }
      : { status: SUBMISSION_RESULTS.failed, error: result.error }
  }

  return {
    status: SUBMISSION_RESULTS.queued,
  }
}

/**
 * Keep the single and batch wire formats distinct, including one-item batches.
 *
 * @param input - One request or an ordered batch of distinct post positions.
 * @param force - Confirms repeat downloads for this submission.
 * @returns Per-item outcomes in input order or a batch-level failure.
 */
export async function submitDownloadRequests(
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
    type: DOWNLOAD_MESSAGES.downloadVideos,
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
      // Multiple replies for the same position make the outcome ambiguous.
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
