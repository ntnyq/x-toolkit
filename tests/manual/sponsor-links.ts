import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright-core'

declare const chrome: Pick<typeof import('wxt/browser').browser, 'storage'>

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  context.setDefaultTimeout(5000)
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const openPage = async (path: string) => {
    const page = await context.newPage()

    await page.goto(new URL(path, worker.url()).href)

    return page
  }
  const [about, settings, popup, history] = await Promise.all([
    openPage('options.html#about'),
    openPage('options.html'),
    openPage('popup.html'),
    openPage('changelog.html'),
  ])
  const toggle = about.locator('#show-sponsor-links')
  const links = [settings, popup, history].map(page =>
    page.locator('a[href$="#support"]'),
  )

  await Promise.all(links.map(link => link.waitFor()))
  assert.equal(await toggle.isChecked(), true)
  const page = await context.newPage()

  await page.route('https://x.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<main data-testid="primaryColumn"></main>',
    }),
  )
  await page.goto('https://x.com/home')
  const search = page.getByRole('combobox')

  for (
    let attempt = 0;
    attempt < 10 && !(await search.isVisible());
    attempt++
  ) {
    await page.keyboard.press('Alt+k')
    await setTimeout(250)
  }

  await search.fill('Patreon')
  const command = page
    .locator('[role="option"]')
    .filter({ hasText: 'Support the project' })

  await command.waitFor()
  links.push(command)
  await toggle.click()
  await Promise.all(links.map(link => link.waitFor({ state: 'detached' })))
  assert.equal(
    await about.evaluate(
      async () =>
        (
          await chrome.storage.local.get<{ showSponsorLinks?: boolean }>(
            'showSponsorLinks',
          )
        ).showSponsorLinks,
    ),
    false,
  )
  await about.setViewportSize({ width: 320, height: 720 })
  await about.reload()
  await about.locator('#show-sponsor-links:enabled').waitFor()
  assert.equal(await toggle.isChecked(), false)
  const card = about.locator('[aria-labelledby="support"]')

  assert.equal(await card.locator('a[href*="patreon.com"]').count(), 2)
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
  await toggle.click()
  await Promise.all(links.map(link => link.waitFor()))
} finally {
  await context.close()
}
