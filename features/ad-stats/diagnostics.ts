import * as v from 'valibot'
import { isRecord } from '~/utils/isRecord'

/**
 * Only schema-like names are retained. Reject entry IDs, free text and numeric suffixes.
 */
const TYPE_NAME =
  /^(?:Timeline|Tweet|User|Community|List|Prompt|Message|Space|Article)[A-Z][A-Za-z]{0,49}$/

/**
 * Bound the number of categories in both persistent and per-response storage.
 */
const MAX_TYPES = 32

/**
 * Accept only a finite list of aggregate counts. Keep an explicit fallback
 * when a placement has no safe type or the list has reached its limit.
 */
export const TypeCountsSchema = v.pipe(
  v.array(
    v.strictObject({
      name: v.pipe(v.string(), v.check(isTypeName)),
      count: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
    }),
  ),
  v.maxLength(MAX_TYPES),
)

/**
 * Type histogram without raw entry identifiers or payloads.
 */
export type TypeCounts = v.InferOutput<typeof TypeCountsSchema>

/**
 * @param name - Proposed schema type or internal fallback bucket.
 * @returns Whether it is safe to display and store.
 */
export function isTypeName(name: string) {
  return name === 'Other' || TYPE_NAME.test(name)
}

/**
 * @param target - Bounded histogram owned by this tab or storage area.
 * @param name - Validated schema label.
 * @param count - Number of placements in this batch.
 */
export function addType(target: TypeCounts, name: string, count = 1) {
  const existing = target.find(item => item.name === name)

  if (existing) {
    existing.count = Math.min(Number.MAX_SAFE_INTEGER, existing.count + count)

    return
  }

  if (target.length >= MAX_TYPES - 1 && name !== 'Other') {
    addType(target, 'Other', count)

    return
  }

  target.push({ name, count })
}

/**
 * Request statuses are derived from allowlisted GraphQL variables only.
 */
export const REQUEST_KEYS = [
  'promotedOn',
  'promotedOff',
  'promotedAbsent',
  'promotedUnknown',
  'eligibilityOn',
  'eligibilityOff',
] as const

/**
 * @param url - URL of an existing X timeline request.
 * @param body - Optional JSON string supplied directly to fetch or XHR.
 * @returns Only boolean status codes. Never read a stream or retain request data.
 */
export function readRequestFlags(
  url: string,
  body?: unknown,
): Partial<Record<(typeof REQUEST_KEYS)[number], 1>> {
  try {
    const params = new URL(url, 'https://x.com').searchParams
    let variables: unknown = params.get('variables')

    if (
      variables === null
      && typeof body === 'string'
      && body.length <= 131072
    ) {
      const json: unknown = JSON.parse(body)

      if (isRecord(json)) {
        variables = json['variables']
      }
    }

    if (typeof variables === 'string' && variables.length <= 131072) {
      variables = JSON.parse(variables)
    }

    if (!isRecord(variables)) {
      return {
        promotedUnknown: 1,
      }
    }

    const enabled = variables['includePromotedContent']
    const eligibility = variables['withQuickPromoteEligibilityTweetFields']

    return {
      [enabled === true
        ? 'promotedOn'
        : enabled === false
          ? 'promotedOff'
          : enabled === undefined
            ? 'promotedAbsent'
            : 'promotedUnknown']: 1,
      ...(typeof eligibility === 'boolean'
        ? { [eligibility ? 'eligibilityOn' : 'eligibilityOff']: 1 }
        : {}),
    }
  } catch {
    return {
      promotedUnknown: 1,
    }
  }
}
