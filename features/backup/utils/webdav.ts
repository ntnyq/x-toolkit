import * as v from 'valibot'
import { readBoundedBlob } from '~/features/file-jobs/utils/readBlob'
import { sha256Hex } from '~/utils/sha256Hex'
import { SYNC_PROVIDERS } from '../constants'
import { MAX_BACKUP_BYTES } from './config'
import { encodeBytes } from './encryption'
import type { SyncProvider } from '../types'

/**
 * Use an existing collection so only one file is ever created.
 */
const FILE_NAME = 'x-toolkit.config.json'

/**
 * Reject ambiguous URLs before requesting permission or constructing authorization.
 * @param input - User-supplied collection URL.
 * @returns Canonical directory with a trailing slash, retaining any HTTPS port.
 */
function normalizeDirectory(input: string) {
  const address = input.trim()

  if (!/^https:\/\/[^/]/i.test(address) || /[?#\\\r\n\t]/.test(address)) {
    throw new Error('address')
  }

  const url = new URL(address)

  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.hostname.includes('*')
    || !url.hostname
  ) {
    throw new Error('address')
  }

  if (!url.pathname.endsWith('/')) {
    url.pathname += '/'
  }

  return url.href
}

/**
 * Basic authentication reserves the first colon for the username separator.
 * Keep password whitespace intact, including for app-specific passwords.
 */
export const WebdavSchema = v.strictObject({
  kind: v.literal(SYNC_PROVIDERS.webdav),
  address: v.pipe(v.string(), v.transform(normalizeDirectory)),
  username: v.pipe(
    v.string(),
    v.nonEmpty(),
    v.check(value => !value.includes(':') && !/[\r\n]/.test(value)),
  ),
  password: v.pipe(
    v.string(),
    v.nonEmpty(),
    v.check(value => !/[\r\n]/.test(value)),
  ),
})

/**
 * Credentials held by the local extension only.
 */
type WebdavConnection = v.InferOutput<typeof WebdavSchema>

/**
 * Scope the encrypted ancestor by directory and account without placing either
 * in extension storage keys visible to content scripts.
 * @param connection - Normalized destination.
 * @returns Stable identity across password changes.
 */
export async function webdavBinding(connection: WebdavConnection) {
  return `backup.webdav.${await sha256Hex(
    JSON.stringify([connection.address, connection.username, FILE_NAME]),
  )}`
}

/**
 * If-Match requires one strong entity tag, including its quotes.
 * @param value - Entity tag supplied by the server.
 * @returns Whether the tag is safe for a conditional replacement.
 */
function isStrongEtag(value: string) {
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) {
    return false
  }

  // RFC 9110 etagc excludes the quote, space, DEL and control characters.
  return Array.from(value.slice(1, -1)).every(character => {
    const code = character.codePointAt(0)!

    return code >= 0x21 && code !== 0x22 && code !== 0x7f && code <= 0xff
  })
}

/**
 * Read and conditionally replace the encrypted WebDAV object. Never forward
 * credentials through redirects or negotiate an unconditional overwrite.
 * @param input - Locally configured HTTPS directory and Basic credentials.
 * @returns Shared remote file adapter.
 */
export async function connectWebdav(
  input: WebdavConnection,
): Promise<SyncProvider> {
  const connection = v.parse(WebdavSchema, input)
  const { address, username, password } = connection
  const file = new URL(FILE_NAME, address).href
  const authorization = `Basic ${encodeBytes(new TextEncoder().encode(`${username}:${password}`))}`

  function request(body?: string, revision?: string) {
    const headers = new Headers({ Authorization: authorization })

    if (body !== undefined) {
      headers.set('Content-Type', 'application/json')

      if (revision === undefined) {
        headers.set('If-None-Match', '*')
      } else {
        if (!isStrongEtag(revision)) {
          throw new Error('etag')
        }

        headers.set('If-Match', revision)
      }
    }

    return fetch(file, {
      headers,
      method: body === undefined ? 'GET' : 'PUT',
      body,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20000),
    })
  }

  async function read() {
    const response = await request()

    if (response.status === 404) {
      await response.body?.cancel()

      return undefined
    }

    const revision = response.headers.get('ETag')

    if (response.status !== 200 || !revision || !isStrongEtag(revision)) {
      await response.body?.cancel()

      throw new Error('webdav')
    }

    const blob = await readBoundedBlob(
      response,
      'application/json',
      MAX_BACKUP_BYTES,
    )

    return {
      revision,
      content: new TextDecoder('utf-8', { fatal: true }).decode(
        await blob.arrayBuffer(),
      ),
    }
  }

  return {
    identity: await webdavBinding(connection),
    read,
    async write(content, revision) {
      if (new TextEncoder().encode(content).length > MAX_BACKUP_BYTES) {
        throw new Error('size')
      }

      const response = await request(content, revision)

      await response.body?.cancel()

      if (response.status === 412 || response.status === 409) {
        throw new Error('stale')
      }

      if (![200, 201, 204].includes(response.status)) {
        throw new Error('webdav')
      }

      // A competing writer may have replaced the file before the server replied.
      const current = await read()

      if (!current || current.content !== content) {
        throw new Error('stale')
      }

      if (current.revision === revision) {
        throw new Error('etag')
      }
    },
  }
}
