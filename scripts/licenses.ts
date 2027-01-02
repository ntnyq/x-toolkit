import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ResolvedPublicFile } from 'wxt'

/**
 * Builds extension notices from the installed runtime dependencies.
 *
 * @returns Public assets with source links matching the installed media-remux version.
 */
export function buildLicenseAssets(): ResolvedPublicFile[] {
  const require = createRequire(import.meta.url)
  const hashesDir = dirname(require.resolve('@noble/hashes/sha2.js'))
  const textDir = dirname(require.resolve('twitter-text/package.json'))
  const gifkitDir = dirname(require.resolve('@ntnyq/gifkit/package.json'))
  const remuxManifest = require.resolve('media-remux/package.json')
  const remuxDir = dirname(remuxManifest)
  const { version } = JSON.parse(readFileSync(remuxManifest, 'utf8')) as {
    version: string
  }
  const source = `https://github.com/ntnyq/media-remux/tree/v${version}`
  const notices = [
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'src/vendor/mediabunny/LICENSE',
  ].map(file => readFileSync(join(remuxDir, file), 'utf8').trimEnd())

  return [
    {
      relativeDest: 'licenses/noble-hashes.txt',
      absoluteSrc: join(hashesDir, 'LICENSE'),
    },
    {
      relativeDest: 'licenses/twitter-text.txt',
      absoluteSrc: join(textDir, 'LICENSE'),
    },
    {
      relativeDest: 'licenses/gifkit.txt',
      absoluteSrc: join(gifkitDir, 'LICENSE'),
    },
    {
      relativeDest: 'licenses/media-remux.txt',
      contents: [
        `media-remux ${version}`,
        '',
        `Source and build instructions: ${source}`,
        `Corresponding MPL-covered source: ${source}/src/vendor/mediabunny`,
        '',
        notices.join('\n\n'),
        '',
      ].join('\n'),
    },
  ]
}
