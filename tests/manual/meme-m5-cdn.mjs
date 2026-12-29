import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'
import { build } from 'wxt'
import approved from '../../assets/meme-packs/approved.json' with { type: 'json' }

const origin = 'https://cdn.example.org/meme-packs/'

process.env.WXT_MEME_PACK_URL = origin
await build({ outDir: 'output/m5-cdn', browser: 'chrome' })
const dir = resolve('output/m5-cdn/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const p = await ctx.newPage()
  const files = []
  let offline = false

  p.setDefaultTimeout(4500)
  await p.route(`${origin}**`, async r => {
    const request = r.request()
    const file = request.url().slice(origin.length)
    const headers = await request.allHeaders()

    assert.ok(!headers.cookie && !headers.referer && !headers.authorization)
    assert.ok(
      /^(?:catalog\.json|v[12]\/manifest\.json|[a-f0-9]{64}\.png)$/.test(file),
    )
    files.push(file)

    if (offline) {
      return r.abort()
    }

    return r.fulfill({
      path: resolve('public/meme-packs', file),
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  const section = p.locator('details').filter({ hasText: 'Developer life' })

  await p.goto(new URL('/options.html#memes', worker.url()).href)
  await section.locator('summary').waitFor()
  assert.equal(files.length, 0)
  await section.locator('summary').click()
  await section.locator('img').nth(2).waitFor()
  assert.equal(files.length, 5)
  assert.ok(
    approved.every(
      i =>
        files.includes(`${i.preview}.png`) && !files.includes(`${i.hash}.png`),
    ),
  )
  await section.getByText('Install v2', { exact: true }).click()
  await section.getByText('Roll back to v1', { exact: true }).waitFor()
  assert.ok(approved.every(i => files.includes(`${i.hash}.png`)))
  offline = true
  await p.reload()
  await section.locator('summary').click()
  await section.getByText(/Could not load/).waitFor()
  await section.getByText('Save a copy', { exact: true }).first().click()
  await section.getByText('Added', { exact: true }).waitFor()
  await section.getByText('Roll back to v1', { exact: true }).click()
  await section.getByText(/Could not load/).waitFor()
  assert.equal(await section.locator('img').count(), 3)
  console.log(
    'CDN simulation passed: deferred previews, verified installation, offline save and interrupted rollback',
  )
} finally {
  await ctx.close()
}
