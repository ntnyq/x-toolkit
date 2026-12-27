import * as v from 'valibot'

/**
 * Preserve only public schema containers. Arbitrary map keys may be user IDs.
 */
const CONTAINERS = new Set([
  'entry',
  'container',
  'item',
  'tweet_results',
  'result',
  'tweet',
  'metadata',
  'details',
  'data',
  'payload',
  'content',
  'itemContent',
  'attributes',
  'properties',
  'promotedMetadata',
  'promoted_metadata',
  'promotion',
  'quick_promote_eligibility',
  '[]',
  '*',
])

/**
 * @param name - Candidate schema key, never the field value.
 * @returns Whether it contains a supported ad-related word.
 */
function isMarker(name: string) {
  return (
    /^[a-z_]{1,60}$/i.test(name)
    && /(?:^|_)(?:ad|ads|advertis(?:er|ing|ement|ements)|promot(?:e|ed|ion|ions|ional)|sponsor(?:ed|ship|s)?)(?:_|$)/i.test(
      name.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2'),
    )
  )
}

/**
 * @param path - Untrusted field location from a page or storage.
 * @returns Whether each component is a public container or a sanitized marker.
 */
function isFieldPath(path: string) {
  if (path === '*') {
    return true
  }

  const parts = path.split('.')
  const key = parts.pop()

  return (
    !!key
    && parts.length >= 2
    && parts.length <= 5
    && parts.every(part => CONTAINERS.has(part))
    && (key === '*' || isMarker(key))
  )
}

/**
 * Limit both the page message and the stored histogram, including overflow.
 */
const MAX_FIELDS = 32

/**
 * Validate the same path and JSON type contract in both extension worlds.
 */
export const FieldSchema = v.strictObject({
  path: v.pipe(v.string(), v.maxLength(192), v.check(isFieldPath)),
  kind: v.picklist([
    'array',
    'object',
    'string',
    'number',
    'boolean',
    'null',
    'other',
  ]),
  count: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1),
    v.maxValue(Number.MAX_SAFE_INTEGER),
  ),
})

/**
 * Counts grouped by path and JSON type, with no example values.
 */
export type FieldCount = v.InferOutput<typeof FieldSchema>

/**
 * Per-response counts cannot exceed the bounded scan budget.
 */
export const FieldsSchema = v.pipe(
  v.array(FieldSchema),
  v.maxLength(MAX_FIELDS),
  v.check(rows => rows.every(row => row.count <= 65535)),
)

/**
 * @param rows - Bounded destination histogram.
 * @param field - A validated aggregate or a single diagnostic observation.
 * @param limit - Maximum count in the page message or persistent store.
 */
export function addField(
  rows: FieldCount[],
  field: FieldCount,
  limit = Number.MAX_SAFE_INTEGER,
) {
  const match = rows.find(
    row => row.path === field.path && row.kind === field.kind,
  )

  if (match) {
    match.count = Math.min(limit, match.count + field.count)
  } else if (
    rows.length < MAX_FIELDS - 1
    || (field.path === '*' && rows.length < MAX_FIELDS)
  ) {
    rows.push({ ...field })
  } else if (rows.length < MAX_FIELDS) {
    rows.push({ path: '*', kind: 'other', count: field.count })
  } else {
    const last = rows[MAX_FIELDS - 1]!

    last.count = Math.min(limit, last.count + field.count)
  }
}

/**
 * @param path - Placement-relative parent segments. Numeric array indexes are omitted.
 * @param name - Candidate field name.
 * @param value - Used only to distinguish the JSON type.
 * @returns A redacted single observation for the histogram.
 */
export function describeField(
  path: string[],
  name: string,
  value: unknown,
): FieldCount {
  const kind = typeof value
  let type: FieldCount['kind'] = 'other'

  if (value === null) {
    type = 'null'
  } else if (Array.isArray(value)) {
    type = 'array'
  } else {
    switch (kind) {
      case 'boolean':
      case 'number':
      case 'string':
      case 'object':
        type = kind
        break
    }
  }

  return {
    path: [
      ...path.map(part => (CONTAINERS.has(part) ? part : '*')),
      isMarker(name) ? name : '*',
    ].join('.'),
    kind: type,
    count: 1,
  }
}
