import * as v from 'valibot'
import { SYNC_PROVIDERS } from '../constants'
import { connectGithub, githubBinding } from './github'
import { connectWebdav, webdavBinding, WebdavSchema } from './webdav'

/**
 * Each destination accepts only its own authentication fields.
 */
export const ConnectionSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal(SYNC_PROVIDERS.github),
    repository: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.nonEmpty()),
    token: v.pipe(v.string(), v.trim(), v.nonEmpty()),
  }),
  WebdavSchema,
])

/**
 * Validated credentials used by the worker or settings view.
 */
export type Connection = v.InferOutput<typeof ConnectionSchema>

/**
 * Host permissions use a hostname match pattern. Requests retain the exact port and path.
 * @param connection - Validated destination.
 * @returns Origin and Firefox data categories for interactive or background checks.
 */
export function syncPermissions(connection: Connection) {
  const host =
    connection.kind === SYNC_PROVIDERS.github
      ? 'api.github.com'
      : new URL(connection.address).hostname

  return {
    origins: [`https://${host}/*`],
    ...(import.meta.env.FIREFOX
      ? {
          data_collection: [
            'websiteContent',
            'authenticationInfo',
            'personallyIdentifyingInfo',
          ],
        }
      : {}),
  }
}

/**
 * Resolve the device-local merge baseline without making a network request.
 * @param connection - Validated destination.
 * @returns Provider-specific storage key.
 */
export async function getBinding(connection: Connection) {
  return connection.kind === SYNC_PROVIDERS.github
    ? githubBinding(connection.repository)
    : webdavBinding(connection)
}

/**
 * Connect only after the corresponding host permission is granted.
 * @param connection - Validated destination.
 * @returns Conditional storage provider shared across sync modes.
 */
export function connectProvider(connection: Connection) {
  return connection.kind === SYNC_PROVIDERS.github
    ? connectGithub(connection.repository, connection.token)
    : connectWebdav(connection)
}
