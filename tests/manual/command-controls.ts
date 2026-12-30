import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  locale: 'en-US',
  viewport: { width: 375, height: 800 },
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  context.setDefaultTimeout(5000)
  const page = await context.newPage()

  await page.route('https://x.com/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<main>Timeline</main>' }),
  )
  await page.goto('https://x.com/home')
  await page.locator('x-toolkit').waitFor({ state: 'attached' })
  await page.keyboard.press('Alt+k')

  const input = page.locator('input[role=combobox]:visible')
  const categories = page.locator('[data-slot=toggle-group-item]:visible')
  const category = categories.nth(1)

  await input.fill('theme')
  await categories.first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Space')
  assert.equal(await category.getAttribute('aria-pressed'), 'true')
  assert.equal(
    await input.inputValue(),
    `${await category.textContent()} theme`,
  )
  await category.click()
  assert.equal(await input.inputValue(), 'theme')
  assert.ok(await input.evaluate(el => el.matches(':focus')))

  await input.fill('')
  await page
    .locator('[data-command-id]:visible')
    .first()
    .click({ button: 'right' })

  const actions = page.locator('[role=option]:visible')

  await actions.first().waitFor()
  assert.ok(await actions.first().evaluate(el => el.matches(':focus')))
  await page.keyboard.press('End')
  assert.ok(await actions.last().evaluate(el => el.matches(':focus')))
  await page.keyboard.press('ArrowDown')
  assert.ok(await actions.first().evaluate(el => el.matches(':focus')))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.locator('form input:visible').waitFor()
  await page.keyboard.press('Escape')
  await input.press('Shift+F10')
  await actions.first().waitFor()
  await page.keyboard.press('F2')
  await page.locator('[data-shortcut-recorder]').waitFor()
} finally {
  await context.close()
}
