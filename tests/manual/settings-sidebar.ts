import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1360, height: 900 },
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  context.setDefaultTimeout(5000)
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()

  page.on('pageerror', error => console.error(error))
  await page.goto(new URL('/options.html', worker.url()).href)
  const sidebar = page.locator('aside#settings-sidebar')
  const links = sidebar.locator('nav a')
  const order = () =>
    links.evaluateAll(rows =>
      rows.map(row => {
        if (!(row instanceof HTMLAnchorElement)) {
          throw new TypeError('Expected a sidebar link')
        }

        return row.hash
      }),
    )
  const sort = sidebar.locator('button[aria-pressed]')
  const grips = sidebar.locator('nav button')

  await sort.waitFor()
  const draft = page.locator('#filename-template')

  assert.equal(await draft.count(), 0)
  await sidebar.locator('a[href="#downloads"]').click()
  await draft.fill('Draft before navigation')
  await sidebar.locator('a[href="#player"]').click()
  await draft.waitFor({ state: 'hidden' })
  await page.goBack()
  assert.equal(await draft.inputValue(), 'Draft before navigation')
  await page.reload()
  await sort.waitFor()
  const initial = await order()

  assert.deepEqual(initial.slice(-2), ['#help', '#about'])
  await sort.click()
  assert.equal(await grips.count(), initial.length - 2)
  const drag = async () => {
    const box = await grips.first().boundingBox()

    assert.ok(box)
    await page.mouse.move(box.x + 10, box.y + 10)
    await page.mouse.down()
    await page.mouse.move(box.x + 20, box.y + 103)
  }

  await drag()
  const durations = () =>
    sidebar.evaluate(el =>
      el
        .getAnimations({ subtree: true })
        .map(a => a.effect?.getTiming().duration),
    )

  assert.ok((await durations()).includes(190))
  assert.equal(await sidebar.locator('.drag-clone[inert]').count(), 1)
  assert.equal((await order())[2], initial[0])
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await sidebar.locator('.drag-clone').waitFor({ state: 'detached' })
  assert.deepEqual(await order(), initial)
  await drag()
  await page.mouse.up()
  assert.ok((await durations()).includes(180))
  await sidebar.locator('.drag-clone').waitFor({ state: 'detached' })
  await page.reload()
  await sort.waitFor()
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLAnchorElement>('aside nav a')?.hash
      === '#downloads',
  )
  assert.equal((await order())[2], initial[0])
  await sort.click()
  await grips.nth(2).press('ArrowUp')
  await page.waitForFunction(
    () =>
      document.activeElement
      === document.querySelectorAll('aside nav button')[1],
  )
  assert.equal((await order())[1], initial[0])
  await page.locator('header button[aria-controls="settings-sidebar"]').click()
  assert.equal((await sidebar.boundingBox())?.width, 64)
  assert.equal(await grips.count(), 0)
  await page.locator('header a[href="#support"]').click()
  await page.locator('#support').waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await page.locator('header [role="combobox"]').click()
  await page.getByRole('option').first().click()
  await page.waitForURL('**#downloads')
  assert.equal(
    await page.evaluate(
      () => document.querySelector('header')?.nextElementSibling?.scrollWidth,
    ),
    320,
  )
} finally {
  await context.close()
}
