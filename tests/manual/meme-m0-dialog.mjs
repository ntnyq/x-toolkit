import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const dir = fileURLToPath(new URL('./meme-m0', import.meta.url))
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  viewport: { width: 900, height: 700 },
})

try {
  const page = context.pages()[0]

  page.setDefaultTimeout(2000)
  page.on('pageerror', e => console.log(e.message))
  const row =
    '<section><div data-testid="tweetTextarea_0" contenteditable="true">draft</div><input type=file accept="image/png,image/jpeg,image/webp" hidden></section>'

  await page.route('**/*', route =>
    route.fulfill({
      contentType: 'text/html',
      body: `<main>${
        row
      }<div data-composer><section data-compose-post-id="post-0"><textarea aria-autocomplete="list"></textarea><input type=file accept="image/*" hidden></section></div></main>`,
    }),
  )
  await page.goto('https://x.com/home')
  await page.waitForSelector('#xtk-m0', { state: 'attached' })
  const panel = page.locator('#xtk-m0')
  const add = panel.getByRole('button', { name: '添加样图' })
  const files = () =>
    page
      .locator('input')
      .evaluateAll(els => els.map(el => el.files[0]?.name || '-'))

  await page.evaluate(() => {
    const dialog = document.querySelector('section')

    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1
    const editor = dialog.firstChild

    document.addEventListener('focusin', e => {
      if (!dialog.contains(e.target)) {
        dialog.focus()
        setTimeout(() => editor.focus(), 30)
      }
    })
  })
  const reply = page.locator('[contenteditable]')

  await reply.click()
  await reply.evaluate(el => {
    window.getSelection().collapse(el.firstChild, 2)
    el.addEventListener('blur', () => {
      el.dataset.blurred = 'yes'
    })
  })

  for (const format of ['jpeg', 'png', 'webp']) {
    await panel.locator(`button[value="${format}"]`).click()
    assert.deepEqual(await files(), ['-', '-'])
  }

  assert.equal(
    await reply.getAttribute('data-blurred'),
    null,
    '切换格式时编辑器失焦',
  )
  await add.click()

  await page.waitForFunction(
    () => document.querySelector('input').files.length === 1,
  )
  assert.deepEqual(await files(), ['m0.webp', '-'])
  assert.equal(await reply.evaluate(el => el === document.activeElement), true)
  assert.equal(await reply.getAttribute('data-blurred'), null)
  assert.equal(await page.evaluate(() => window.getSelection().anchorOffset), 2)
  await page.keyboard.type('X')
  assert.equal(await reply.textContent(), 'drXaft')
  await reply.evaluate(el => {
    const input = el.parentElement.querySelector('input')

    input.value = ''
    const remove = document.createElement('button')

    remove.dataset.testid = 'removeMedia'
    remove.textContent = 'Remove'
    remove.addEventListener('click', () => remove.remove())
    el.parentElement.append(remove)
    el.blur()
  })
  assert.equal(await add.isDisabled(), true)
  await page.locator('[data-testid="removeMedia"]').click()
  assert.equal(await add.isEnabled(), true)
  await panel.getByRole('button', { name: 'PNG' }).click()
  await add.click()
  await page.waitForFunction(
    () => document.querySelector('input').files[0]?.name === 'm0.png',
  )
  assert.deepEqual(await files(), ['m0.png', '-'])
  assert.equal(await reply.evaluate(el => el === document.activeElement), true)
} finally {
  await context.close()
}
