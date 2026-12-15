import * as v from 'valibot'
import { browser } from '#imports'
import { ArchiveResponseSchema } from '~/schemas/archive/messages'
import type { ArchiveRequest } from '~/schemas/archive/messages'

/**
 * Sends an archive command and validates the background reply.
 *
 * @param request - Archive command and its payload.
 * @returns The successful response with any command-specific data.
 * @throws An error carrying the reported failure code when the command is rejected.
 */
export async function sendArchiveRequest(request: ArchiveRequest) {
  const result = v.parse(
    ArchiveResponseSchema,
    await browser.runtime.sendMessage(request),
  )

  if (!result.ok) {
    throw new Error(result.error ?? 'invalid')
  }

  return result
}
