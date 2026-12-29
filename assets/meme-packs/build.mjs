import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import approved from './approved.json' with { type: 'json' }

/**
 * Original vector drawings. No fonts, external images or network input.
 */
const DESIGNS = [
  [
    'ship',
    '上线',
    'Deploy',
    '公開',
    '배포',
    '#adf6c3',
    'M142 210l20-21 20 21m36 0 20-21 20 21M175 232q25 35 50 0',
    'M200 122V49m-32 32 32-32 32 32',
  ],
  [
    'undo',
    '回滚',
    'Rollback',
    'ロールバック',
    '롤백',
    '#ffbc99',
    'M143 189l36 17-36 14m114-31-36 17 36 14M178 251q22-32 44 0',
    'M171 96h45a24 24 0 1 0 0-48h-26m3 24-24 24 24 24',
  ],
  [
    'fix',
    '修复',
    'Fixed',
    '修正',
    '수정',
    '#b6ceff',
    'M146 201h32m53-12v22M175 230q16 32 50 0',
    'M164 78l26 25 50-55',
  ],
]
/**
 * Only approved source types enter the reproducible sample build.
 */
const ROOT = new URL('../../public/meme-packs/', import.meta.url)
/**
 * Reject repeated renditions across the package.
 */
const hashes = new Set()
/**
 * Verified metadata in stable release order.
 */
const items = []

await mkdir(ROOT, { recursive: true })
await copyFile(
  new URL('../../LICENSE', import.meta.url),
  new URL('LICENSE', ROOT),
)

for (const [id, zh, en, ja, ko, color, face, icon] of DESIGNS) {
  const rights = {
    author: 'X Toolkit (Codex)',
    source: `assets/meme-packs/build.mjs#${id}`,
    license: 'MIT',
    evidence: 'LICENSE',
    attribution: 'Retain the project MIT notice',
  }

  assert.ok(Object.values(rights).every(Boolean) && rights.license === 'MIT')
  assert.ok([zh, en, ja, ko].every(value => value.trim()))
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 400 400">
  <rect width="400" height="400" fill="${color}"/>
  <g stroke="#17233d" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" fill="none">
  <path d="${icon}"/>
  <path d="M99 308l-17 44h45l9-42m130 0 9 42h45l-17-44" fill="#17233d"/>
  <rect x="55" y="135" width="300" height="180" rx="42" fill="#fff9e9"/>
  <rect x="79" y="159" width="252" height="123" rx="26" fill="#17233d"/>
  <path stroke="${color}" d="${face}"/>
  <path stroke-width="7" d="M280 298h20"/>
  <path d="M37 72h30M52 57v30m270 8h22m-11-11v22" stroke-width="7"/>
  </g></svg>`)
  const files = []

  for (const width of [640, 160]) {
    const data = await sharp(svg).resize(width).png().toBuffer()
    const hash = createHash('sha256').update(data).digest('hex')

    assert.ok(!hashes.has(hash) && data.length < 256 * 1024)
    hashes.add(hash)
    await writeFile(new URL(`${hash}.png`, ROOT), data)
    files.push(hash)
  }

  items.push({ id, zh, en, ja, ko, rights, hash: files[0], preview: files[1] })
}

/**
 * Preserve the previous manifest for explicit rollback.
 */
const versions = [1, 2]

for (const version of versions) {
  const dir = new URL(`v${version}/`, ROOT)

  await mkdir(dir, { recursive: true })
  await writeFile(
    new URL('manifest.json', dir),
    `${JSON.stringify(
      { version, items: items.slice(0, version + 1) },
      null,
      2,
    )}\n`,
  )
}

await writeFile(
  new URL('catalog.json', ROOT),
  `{\n  "latest": 2,\n  "versions": [${versions.join(', ')}]\n}\n`,
)
// Never replace reviewed digests during a browser build.
assert.deepEqual(
  items,
  approved,
  'Generated pack differs from the reviewed assets',
)
