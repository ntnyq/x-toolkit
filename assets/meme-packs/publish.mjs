import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import approved from './approved.json' with { type: 'json' }

/**
 * Validate the entire local release before allowing any writes to R2.
 */
const root = new URL('../../public/meme-packs/', import.meta.url)
/**
 * Preserve content-addressed objects across rollbacks.
 */
const files = new Set(['LICENSE'])

assert.deepEqual(
  await readFile(new URL('LICENSE', root)),
  await readFile(new URL('../../LICENSE', import.meta.url)),
)

for (const item of approved) {
  for (const hash of [item.hash, item.preview]) {
    assert.match(hash, /^[a-f0-9]{64}$/)
    const file = `${hash}.png`

    assert.equal(
      createHash('sha256')
        .update(await readFile(new URL(file, root)))
        .digest('hex'),
      hash,
    )
    files.add(file)
  }
}

for (const version of [1, 2]) {
  const file = `v${version}/manifest.json`

  assert.deepEqual(JSON.parse(await readFile(new URL(file, root), 'utf8')), {
    version,
    items: approved.slice(0, version + 1),
  })
  files.add(file)
}

/**
 * Publish the mutable pointer last. A failed upload leaves the old catalog in service.
 */
const catalog = JSON.parse(
  await readFile(new URL('catalog.json', root), 'utf8'),
)

assert.deepEqual(catalog.versions, [1, 2])
assert.ok(catalog.versions.includes(catalog.latest))
files.add('catalog.json')

for (const file of files) {
  if (!process.argv.includes('--publish')) {
    console.log('Dry run:', file)
    continue
  }

  const { R2_ACCOUNT_ID: account, R2_BUCKET: bucket } = process.env

  assert.ok(account && /^[a-f0-9]{32}$/.test(account))
  assert.ok(bucket && /^[a-z0-9-]+$/.test(bucket))
  execFileSync(
    'aws',
    [
      '--endpoint-url',
      `https://${account}.r2.cloudflarestorage.com`,
      '--region',
      'auto',
      's3',
      'cp',
      fileURLToPath(new URL(file, root)),
      `s3://${bucket}/meme-packs/${file}`,
      '--cache-control',
      file === 'catalog.json'
        ? 'no-cache'
        : 'public,max-age=31536000,immutable',
    ],
    { stdio: 'inherit' },
  )
}
