import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  viewport: { width: 780, height: 680 },
})

try {
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const options = await ctx.newPage()

  await options.goto(new URL('/options.html#memes', worker.url()).href)
  const images = await options.evaluate(() =>
    ['png', 'jpeg', 'webp'].map((format, index) => {
      const c = document.createElement('canvas')

      c.width = 320
      c.height = 180
      const pen = c.getContext('2d')

      pen.fillStyle = ['#1786ff', '#32ae91', '#e89331'][index]
      pen.fillRect(0, 0, 320, 180)

      return c.toDataURL(`image/${format}`).split(',')[1]
    }),
  )

  await options
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      images.map((data, i) => ({
        name: ['你说得对.png', 'green.jpeg', 'orange.webp'][i],
        mimeType: ['image/png', 'image/jpeg', 'image/webp'][i],
        buffer: Buffer.from(data, 'base64'),
      })),
    )
  await options
    .getByText('orange', { exact: true })
    .first()
    .waitFor({ timeout: 4000 })
  const p = await ctx.newPage()

  p.setDefaultTimeout(4000)
  p.on('pageerror', e => console.log(e.message))
  const row =
    '<section><div data-testid="tweetTextarea_0" contenteditable="true">draft</div><div data-testid="toolBar"><input type="file" accept="image/*" hidden></div></section>'

  await p.route('**/*', r =>
    r.request().url() === 'https://x.com/home'
      ? r.fulfill({
          contentType: 'text/html',
          body: `<main>${row}</main>`,
        })
      : r.request().url().startsWith('chrome-extension:')
        ? r.continue()
        : r.abort(),
  )
  await p.goto('https://x.com/home')
  const trigger = p.getByRole('button', { name: 'Insert meme' })
  const panel = p.locator('x-toolkit-picker')
  const reply = p.locator('[contenteditable]').last()

  await p.evaluate(() => {
    document.addEventListener('change', e => {
      if (e.target.type === 'file') {
        const media = document.createElement('div')

        media.dataset.testid = 'removeMedia'
        const scope = e.target.closest('[data-compose-post-id],section')

        if (!Object.hasOwn(scope.dataset, 'noPreview')) {
          scope.append(media)
        }
      }
    })
  })

  async function open() {
    await reply.click()
    await reply.evaluate(el => window.getSelection().collapse(el.firstChild, 2))
    await trigger.click()
    await panel.waitFor({ state: 'attached' })
    await p.waitForFunction(
      () => document.activeElement.tagName === 'X-TOOLKIT-PICKER',
    )
  }

  await open()
  await p.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(
    await reply.evaluate(
      el =>
        document.activeElement === el
        && window.getSelection().anchorOffset === 2,
    ),
    true,
  )
  await reply.evaluate(el => {
    el.blur()
    el.addEventListener(
      'focus',
      () =>
        requestAnimationFrame(() => {
          const input = document.querySelector('input[type=file]')

          input.replaceWith(input.cloneNode(true))
        }),
      { once: true },
    )
  })
  await trigger.click()
  await panel.waitFor({ state: 'attached' })
  await p.waitForTimeout(300)
  await p.keyboard.press('ArrowRight')
  await p.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached' })
  assert.equal(
    await p.locator('input[type=file]').evaluate(input => input.files[0].type),
    'image/jpeg',
  )
  await p.evaluate(() => {
    document.querySelector('[data-testid=removeMedia]').remove()
    document.querySelector('input[type=file]').value = ''
  })
  await p.evaluate(
    html =>
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div role="dialog"><button aria-label="Close">Close</button>${html}</div>`,
      ),
    row,
  )

  await p.evaluate(() => {
    const dialog = document.querySelector('[role=dialog]')
    const boundary = dialog.querySelector('section')

    document.addEventListener('focusin', event => {
      if (dialog.isConnected && !boundary.contains(event.target)) {
        boundary.querySelector('[contenteditable]').focus()
      }
    })
  })

  for (const [term, format] of [
    ['nsdd', 'png'],
    ['green', 'jpeg'],
    ['orange', 'webp'],
  ]) {
    await open()

    if (term === 'green') {
      await p.keyboard.type('gre')
      await p.waitForTimeout(300)
      await p.keyboard.type('enz')
      await p.waitForTimeout(300)
      await p.keyboard.press('Enter')
      assert.equal(await panel.count(), 1)
      assert.equal(
        await p
          .locator('[role=dialog] input[type=file]')
          .evaluate(el => el.files.length),
        0,
      )
      await p.keyboard.press('Backspace')
    } else {
      await p.keyboard.type(term)
    }

    await p.evaluate(() =>
      document.querySelector('[role=dialog] button[aria-label=Close]').focus(),
    )
    assert.equal(
      await p.evaluate(() => document.activeElement.tagName),
      'X-TOOLKIT-PICKER',
    )
    await p.waitForTimeout(420)

    await p.keyboard.press('Enter')
    await panel.waitFor({ state: 'detached' })
    assert.deepEqual(
      await p
        .locator('input[type=file]')
        .evaluateAll(els => els.map(el => el.files[0]?.name ?? '-')),
      ['-', `meme.${format}`],
    )
    assert.equal(await reply.textContent(), 'draft')
    assert.equal(
      await reply.evaluate(
        el =>
          document.activeElement === el
          && window.getSelection().anchorOffset === 2,
      ),
      true,
    )
    await p.evaluate(() => {
      document.querySelector('[data-testid=removeMedia]').remove()
      document.querySelector('[role=dialog] input').value = ''
    })
  }

  await p.setViewportSize({ width: 360, height: 540 })

  const focusSession = await ctx.newCDPSession(p)

  await focusSession.send('Emulation.setFocusEmulationEnabled', {
    enabled: false,
  })

  for (const mode of ['occupied', 'replaced', 'ambiguous', 'differentRow']) {
    await open()
    await p.keyboard.type('green')

    if (mode !== 'replaced') {
      await options.bringToFront()
      await p.bringToFront()
    }

    await p.evaluate(mode => {
      const input = document.querySelector('[role=dialog] input')

      if (mode === 'ambiguous') {
        input.after(input.cloneNode(true))
      } else if (mode === 'differentRow') {
        input.closest('section').dataset.composePostId = 'changed'
        input.replaceWith(input.cloneNode(true))
      } else if (mode === 'replaced') {
        input.replaceWith(input.cloneNode(true))
      } else {
        input.insertAdjacentHTML(
          'afterend',
          '<div data-testid="attachments"></div>',
        )
      }
    }, mode)
    await p.waitForTimeout(400)
    const download = p.waitForEvent('download', { timeout: 3500 })

    await p.keyboard.press('Enter')
    await p.waitForTimeout(280)
    await p.keyboard.press('Tab')
    await p.keyboard.press('Tab')
    await p.keyboard.press('Enter')
    assert.equal((await download).suggestedFilename(), 'meme.jpeg')
    assert.deepEqual(
      await p
        .locator('input[type=file]')
        .evaluateAll(els => els.map(el => el.files.length)),
      mode === 'ambiguous' ? [0, 0, 0] : [0, 0],
    )
    await p.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
    await p.evaluate(() => {
      document.querySelector('[data-testid=attachments]')?.remove()
      document.querySelectorAll('[role=dialog] input')[1]?.remove()
      delete document.querySelector('[role=dialog] section').dataset
        .composePostId
    })
  }

  await p.evaluate(() => {
    document.querySelector('[role=dialog]').remove()
    document.querySelector('main').innerHTML =
      '<div data-composer><div data-compose-post-id="post-0"><textarea aria-autocomplete="list">textarea draft</textarea><input type="file" accept="image/*" hidden></div><section><div data-truncated-list></div></section></div>'
  })
  const area = p.locator('textarea')

  await area.focus()
  await area.evaluate(el => el.setSelectionRange(2, 5))
  await trigger.click()
  await panel.waitFor({ state: 'attached' })
  await p.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.deepEqual(
    await area.evaluate(el => [el.value, el.selectionStart, el.selectionEnd]),
    ['textarea draft', 2, 5],
  )
  await trigger.click()
  await p.keyboard.type('green')
  await p.waitForTimeout(400)
  await p.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached' })
  assert.deepEqual(
    await area.evaluate(el => [el.value, el.selectionStart, el.selectionEnd]),
    ['textarea draft', 2, 5],
  )
  const file = p.locator('input[type=file]')

  assert.equal(await file.evaluate(el => el.files[0].name), 'meme.jpeg')
  await p.evaluate(() => {
    document.querySelector('[data-testid=removeMedia]').remove()
    document.querySelector('input[type=file]').value = ''
    document.querySelector('[data-compose-post-id]').dataset.noPreview = ''
  })
  await trigger.click()
  await p.keyboard.type('orange')
  await p.waitForTimeout(400)
  await p.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached', timeout: 1000 })
  assert.equal(await area.evaluate(el => el === document.activeElement), true)
  await p.waitForTimeout(6300)
  assert.equal(await panel.count(), 0)
  assert.equal(await area.evaluate(el => el === document.activeElement), true)
  assert.equal(await file.evaluate(el => el.files[0].name), 'meme.webp')
  await p.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  const usage = await options.evaluate(async () => {
    const request = indexedDB.open('x-toolkit-memes')
    const db = await new Promise(resolve => {
      request.onsuccess = () => resolve(request.result)
    })
    const all = db.transaction('items').objectStore('items').getAll()
    const items = await new Promise(resolve => {
      all.onsuccess = () => resolve(all.result)
    })

    db.close()

    return Object.fromEntries(items.map(item => [item.name, item.uses]))
  })

  assert.deepEqual(usage, { green: 3, orange: 1, 你说得对: 1 })
  console.log('Textarea insertion, timeout and confirmed usage counts passed')
  console.log(
    'Escape, dialog targeting, pinyin, PNG, JPEG, WebP and caret restoration passed',
  )
} finally {
  await ctx.close()
}
