import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  viewport: { width: 360, height: 640 },
})

try {
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const options = await context.newPage()

  context.setDefaultTimeout(4000)
  await options.goto(new URL('/options.html#memes', worker.url()).href)
  const pack = options.locator('details').filter({ hasText: 'Developer life' })

  await pack.locator('summary').click()
  await pack.getByRole('button', { name: 'Install v2' }).click()
  await pack.getByRole('button', { name: 'Roll back to v1' }).waitFor()
  const page = await context.newPage()
  const session = await context.newCDPSession(page)
  const row =
    '<section><div data-testid="tweetTextarea_0" role="textbox" contenteditable="true"></div><div data-testid="toolBar"><input type="file" accept="image/*" hidden></div></section>'
  const editor = page.locator('[contenteditable]').first()
  const picker = page.locator('x-toolkit-picker')
  const file = page.locator('input[type=file]').first()
  const count = () => file.evaluate(input => input.files.length)
  const text = () => editor.evaluate(e => e.textContent.trim())
  const results = async () =>
    (await session.send('Accessibility.getFullAXTree')).nodes.filter(
      n =>
        n.role.value === 'button'
        && ['Rollback', 'Fixed', 'Deploy'].includes(n.name?.value),
    )
  const wait = async () => {
    for (let i = 0; i < 40; i++) {
      const list = await results()

      if (list.length) {
        return list
      }

      await page.waitForTimeout(50)
    }

    throw new Error(
      `No results for ${await text()}, picker count ${await picker.count()}`,
    )
  }
  const preview = () =>
    page.evaluate(() => {
      const media = document.createElement('div')

      media.dataset.testid = 'removeMedia'
      document.querySelector('section').append(media)
    })
  const reset = async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Insert meme' }).waitFor()
    await editor.click()
  }

  page.on('pageerror', e => console.error(e.stack))
  await page.route('https://x.com/home', route =>
    route.fulfill({ contentType: 'text/html', body: `<main>${row}</main>` }),
  )
  await page.goto('https://x.com/home')
  await reset()
  await page.keyboard.type('https://x.com/:huigun 12:30')
  assert.equal(await picker.count(), 0)
  await page.keyboard.type(' :huigun')
  await wait()
  await page.keyboard.press('Escape')
  assert.equal(await count(), 0)
  assert.match(await text(), /:huigun$/)
  await picker.waitFor({ state: 'detached' })
  await reset()
  await editor.evaluate(el => {
    el.addEventListener('input', () => {
      const toolbar = document.querySelector('[data-testid=toolBar]')
      const next = toolbar.cloneNode(false)

      next.append(toolbar.querySelector('input').cloneNode(true))
      toolbar.replaceWith(next)
    })
  })
  await page.keyboard.type('draft :hg')
  await wait()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('input').files.length === 1,
  )
  assert.match(await text(), /:hg$/)
  await preview()
  await page.waitForFunction(
    () =>
      !document.querySelector('[contenteditable]').textContent.includes(':hg'),
  )
  assert.equal(await text(), 'draft')
  await page.keyboard.press('ControlOrMeta+z')
  assert.match(await text(), /:hg$/)
  assert.equal(await picker.count(), 0)
  console.log('Link, time, Escape, keyboard selection, preview and undo passed')
  await reset()
  await page.keyboard.insertText('：')
  await session.send('Input.imeSetComposition', {
    text: '回滚',
    selectionStart: 2,
    selectionEnd: 2,
  })
  await page.waitForTimeout(150)
  assert.equal(await picker.count(), 0)
  await session.send('Input.insertText', { text: '回滚' })
  const [choice] = await wait()
  const { model } = await session.send('DOM.getBoxModel', {
    backendNodeId: choice.backendDOMNodeId,
  })
  const [x, y, , , right, bottom] = model.border

  assert.ok(x >= 0 && right <= 360 && y >= 0 && bottom <= 640)
  await page.mouse.click((x + right) / 2, (y + bottom) / 2)
  await page.waitForFunction(
    () => document.querySelector('input').files.length === 1,
  )
  assert.equal(await text(), '：回滚')
  await page.keyboard.type(' more')
  await preview()
  await page.waitForTimeout(120)
  assert.equal(await text(), '：回滚 more')
  console.log('IME, narrow layout, mouse and late preview passed')
  await reset()
  await preview()
  await page.keyboard.type(':hg')
  assert.equal(await picker.count(), 0)
  await reset()
  await page.keyboard.type(':hg')
  await wait()
  await page.keyboard.press('ArrowLeft')
  await picker.waitFor({ state: 'detached' })
  assert.equal(await count(), 0)
  await reset()
  await page.evaluate(
    html =>
      document.body.insertAdjacentHTML(
        'beforeend',
        `<aside role="dialog">${html}</aside>`,
      ),
    row,
  )
  await page.locator('[role=dialog] [contenteditable]').click()
  await page.keyboard.type(':huigun')
  await wait()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('aside input').files.length === 1,
  )
  assert.equal(await count(), 0)
  console.log('Occupied editor, caret movement and reply isolation passed')
  await reset()
  await page.keyboard.type(':e')
  const list = await wait()

  assert.ok(list.length > 1)
  await page.keyboard.press('ArrowDown')
  const selected = (await results()).find(n =>
    n.properties.some(p => p.name === 'pressed' && p.value.value === 'true'),
  )

  assert.equal(selected?.name.value, list[1].name.value)
  await page.keyboard.press('Shift+Enter')
  await picker.waitFor({ state: 'detached' })
  assert.equal(await count(), 0)
  await reset()
  await page.evaluate(() => {
    document.body.innerHTML =
      '<div data-composer><section data-compose-post-id="post-0"><textarea aria-autocomplete="list"></textarea><input type="file" accept="image/*" hidden></section><section><div data-truncated-list></div></section></div>'
  })
  const area = page.locator('textarea')

  await area.click()
  await page.keyboard.type('hello :huigun')
  await wait()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('input').files.length === 1,
  )
  await preview()
  await page.waitForFunction(
    () => document.querySelector('textarea').value === 'hello ',
  )
  assert.equal(await area.inputValue(), 'hello ')
  console.log('Arrow selection, modified Enter and textarea passed')
  await reset()
  await page.keyboard.type(':huigun')
  await wait()
  await file.evaluate(input => input.after(input.cloneNode(true)))
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  assert.deepEqual(
    await page
      .locator('input[type=file]')
      .evaluateAll(inputs => inputs.map(el => el.files.length)),
    [0, 0],
  )
  assert.equal(await text(), ':huigun')
  await reset()
  await page.keyboard.type(':huigun')
  await wait()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('input').files.length === 1,
  )
  await page
    .getByRole('button', { name: 'Download image' })
    .waitFor({ timeout: 8000 })
  assert.equal(await text(), ':huigun')
  assert.equal(await count(), 1)
  console.log('Ambiguous input and missing preview preserve text without retry')
} finally {
  await context.close()
}
