import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

interface LocalStorageReader {
  get: (
    key: string | string[] | Record<string, unknown> | null | undefined,
  ) => Promise<Record<string, unknown>>
}

declare const chrome: { storage: { local: LocalStorageReader } }
declare const window: Window & { finishLanguage?: () => void }

const dir = await mkdtemp(resolve('dist/settings-start-'))

await cp('dist/chrome-mv3', dir, { recursive: true })
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const url = new URL('/options.html#shortcuts', worker.url()).href
  const page = await context.newPage()
  const ready = page.getByPlaceholder('Search commands…')

  const inventory = await readFile('dist/chrome-mv3.files', 'utf8')
  const app = inventory
    .split('\n')
    .find(name => /^chunks\/App-.*\.js$/.test(name))

  assert.ok(app)
  const modulePath = resolve(dir, app)

  await rename(modulePath, `${modulePath}.disabled`)
  await page.goto(url)
  const retry = page.locator('#settings-startup button')

  await retry.waitFor({ timeout: 3500 })
  assert.equal(await page.locator('#app main').count(), 0)
  await rename(`${modulePath}.disabled`, modulePath)
  await retry.click()
  await ready.waitFor({ timeout: 3500 })
  assert.equal(page.url(), url)
  console.log('settings module recovery')

  const other = await context.newPage()

  await page.addInitScript(() => {
    const local = chrome.storage.local
    const get = local.get.bind(local)

    local.get = key =>
      key === 'language'
        ? new Promise(resolveRead => {
            window.finishLanguage = () => resolveRead({ language: 'zh-CN' })
          })
        : get(key)
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    () => typeof window.finishLanguage === 'function',
    null,
    { timeout: 3000 },
  )
  await other.bringToFront()
  await page.bringToFront()
  const mounted = await ready
    .waitFor({ timeout: 1800 })
    .then(() => true)
    .catch(() => false)

  console.log(
    'pending language',
    await page.evaluate(() => ({
      mounted: !!document.querySelector('#app main'),
      blank: !document.body.textContent.trim(),
      visibility: document.visibilityState,
    })),
  )
  await page.evaluate(() => window.finishLanguage?.())
  await page.waitForFunction(
    () => document.documentElement.lang.startsWith('zh'),
    null,
    { timeout: 3000 },
  )
  await page.getByPlaceholder('搜索命令…').waitFor({ timeout: 3000 })
  assert.equal(await page.locator('#settings-startup').count(), 0)
  console.log('late locale applied')
  assert.ok(mounted, 'Settings unavailable while language read is pending')
} finally {
  await context.close()
  await rm(dir, { recursive: true, force: true })
}
