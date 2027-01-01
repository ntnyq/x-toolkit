import * as v from 'valibot'
import { MAX_BACKUP_BYTES } from './config'
import { decodeBytes, encodeBytes } from './encryption'
import type { SyncProvider } from '../types'

/**
 * Same local binding for both manual reviews and background runs.
 * @param repository - Normalized owner and repository name.
 * @returns Key of the encrypted common ancestor.
 */
export function githubBinding(repository: string) {
  return `backup.github.${repository}`
}

/**
 * Fixed path shared by all devices on the repository's default branch.
 */
const CONFIG_PATH = 'x-toolkit/v1/config.json'

/**
 * Pin the repository identity separately from its mutable name.
 */
const RepositorySchema = v.object({
  id: v.pipe(v.number(), v.safeInteger()),
  private: v.literal(true),
  visibility: v.literal('private'),
  default_branch: v.pipe(v.string(), v.nonEmpty()),
})

/**
 * Only ordinary inline files within the sync budget are supported.
 */
const FileSchema = v.object({
  type: v.literal('file'),
  path: v.literal(CONFIG_PATH),
  encoding: v.literal('base64'),
  size: v.pipe(v.number(), v.maxValue(MAX_BACKUP_BYTES)),
  sha: v.pipe(v.string(), v.regex(/^[a-f0-9]{40}$/)),
  content: v.pipe(v.string(), v.maxLength(MAX_BACKUP_BYTES * 2)),
  submodule_git_url: v.optional(v.never()),
  target: v.optional(v.never()),
})

/**
 * Bind a dedicated repository and check its visibility on every operation.
 * @param repository - Owner and repository name.
 * @param token - Fine-grained token scoped to this repository.
 * @returns Conditional storage adapter.
 */
export async function connectGithub(
  repository: string,
  token: string,
): Promise<SyncProvider> {
  if (
    !/^[\w-]+\/[\w.-]+$/.test(repository)
    || /\/\.{1,2}$/.test(repository)
    || !token
  ) {
    throw new Error('repository')
  }

  async function request(path: string, body?: object) {
    const response = await fetch(
      `https://api.github.com/repos/${repository}${path}`,
      {
        method: body ? 'PUT' : 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: body && JSON.stringify(body),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(20000),
      },
    )

    if (body && (response.status === 409 || response.status === 422)) {
      throw new Error('stale')
    }

    if (
      !response.ok
      && (response.status !== 404 || body || !path.startsWith('/contents/'))
    ) {
      throw new Error('github')
    }

    return response
  }

  async function readIdentity() {
    const repo = v.parse(RepositorySchema, await (await request('')).json())

    return {
      identity: JSON.stringify([
        'github',
        repo.id,
        repo.default_branch,
        CONFIG_PATH,
      ]),
      branch: repo.default_branch,
    }
  }

  const { identity, branch } = await readIdentity()

  async function verify() {
    if ((await readIdentity()).identity !== identity) {
      throw new Error('stale')
    }
  }

  const path = `/contents/${CONFIG_PATH}`

  return {
    identity,
    async read() {
      await verify()
      const ref = encodeURIComponent(branch)
      const response = await request(`${path}?ref=${ref}`)

      if (response.status === 404) {
        // A missing branch, inaccessible history or a deleted file must never initialize a space.
        const history = await (
          await request(`/commits?sha=${ref}&path=${CONFIG_PATH}&per_page=1`)
        ).json()

        if (!Array.isArray(history) || history.length) {
          throw new Error('missing')
        }

        return undefined
      }

      const file = v.parse(FileSchema, await response.json())
      const bytes = decodeBytes(file.content)

      if (bytes.length !== file.size) {
        throw new Error('size')
      }

      return {
        revision: file.sha,
        content: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      }
    },
    async write(content, revision) {
      if (content.length > MAX_BACKUP_BYTES) {
        throw new Error('size')
      }

      await verify()
      await request(path, {
        branch,
        sha: revision,
        message: 'Update encrypted X Toolkit settings',
        content: encodeBytes(new TextEncoder().encode(content)),
      })
    },
  }
}
