import * as v from 'valibot'
import { browser } from '#imports'
import type { HistoryRequest } from '~/schemas/browsing-history/messages'

/**
 * Validates the reply at each call site and rejects missing or stale responses.
 */
export async function requestHistory<T>(
  request: HistoryRequest,
  schema: v.GenericSchema<unknown, T>,
) {
  const result: unknown = await browser.runtime.sendMessage(request)

  return v.parse(schema, result)
}

/**
 * Only an explicit acknowledgment indicates an action succeeded.
 */
export function changeHistory(request: HistoryRequest) {
  return requestHistory(request, v.literal(true))
}
