import * as v from 'valibot'
import { browser } from '#imports'
import { ArchiveResponseSchema } from '~/schemas/archive/messages'
import type { ArchiveRequest } from '~/schemas/archive/messages'

export async function send(request: ArchiveRequest) {
  const result = v.parse(
    ArchiveResponseSchema,
    await browser.runtime.sendMessage(request),
  )

  if (!result.ok) {
    throw new Error(result.error ?? 'invalid')
  }

  return result
}
