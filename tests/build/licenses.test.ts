import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { buildLicenseAssets } from '../../scripts/licenses'

test('includes the installed noble hashes license in the extension', () => {
  const asset = buildLicenseAssets().find(
    file => file.relativeDest === 'licenses/noble-hashes.txt',
  )

  expect(asset).toBeDefined()

  if (!asset || !('absoluteSrc' in asset)) {
    throw new Error('Missing noble hashes license source')
  }

  expect(readFileSync(asset.absoluteSrc, 'utf8')).toBe(
    readFileSync(
      new URL('../../node_modules/@noble/hashes/LICENSE', import.meta.url),
      'utf8',
    ),
  )
})
