import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'
import approved from '../../assets/meme-packs/approved.json' with { type: 'json' }

const dir = resolve('dist/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  viewport: { width: 360, height: 640 },
})

try {
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const p = await ctx.newPage()

  p.setDefaultTimeout(4500)
  p.on('pageerror', e => console.log(e.message))
  const section = p.locator('details').filter({ hasText: 'Developer life' })
  const button = name => section.getByRole('button', { name, exact: true })
  const open = () => section.locator('summary').click()

  await p.goto(new URL('/options.html#memes', worker.url()).href)
  await open()
  await section.locator('img').nth(2).waitFor()
  await button('Install v2').click()
  await button('Roll back to v1')
    .waitFor()
    .catch(async error => {
      console.log(await section.textContent())

      throw error
    })
  assert.equal(await section.locator('img').count(), 3)
  assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth))
  await button('Roll back to v1').click()
  await button('Update to v2').waitFor()
  assert.equal(await section.locator('img').count(), 2)
  await button('Update to v2').click()
  await button('Roll back to v1')
    .waitFor()
    .catch(async error => {
      console.log(await section.textContent())

      throw error
    })
  await ctx.setOffline(true)
  await p.reload()
  await open()
  await button('Save a copy').last().click()
  await p.getByText('Fixed', { exact: true }).last().waitFor()
  await button('Save a copy').last().click()
  await section.getByText('Already saved', { exact: true }).waitFor()
  const x = await ctx.newPage()

  x.setDefaultTimeout(5000)
  await x.route('https://x.com/home', r =>
    r.fulfill({
      contentType: 'text/html',
      body: '<main data-testid="primaryColumn"><button id="other">Other</button><section><div data-testid="tweetTextarea_0" aria-describedby="placeholder-test" contenteditable="true">draft</div><div data-testid="toolBar"><input type="file" accept="image/*" hidden></div></section></main>',
    }),
  )
  await x.goto('https://x.com/home')
  await x.locator('[contenteditable]').click()
  await x.getByRole('button', { name: 'Insert meme' }).click()
  const panel = x.locator('x-toolkit-picker')

  await panel.waitFor({ state: 'attached' })
  await x.waitForFunction(
    () => document.activeElement.tagName === 'X-TOOLKIT-PICKER',
  )
  await x.keyboard.type('huigun')
  await x.waitForTimeout(300)
  await x.evaluate(rebuild => {
    window.addEventListener(
      'blur',
      () => {
        const toolbar = document.querySelector('[data-testid=toolBar]')
        const input = toolbar.querySelector('input')
        const next = toolbar.cloneNode(false)

        next.append(input.cloneNode(true))
        const editor = document.querySelector('[contenteditable]')
        const collapsed = document.createElement('div')

        if (rebuild) {
          toolbar.closest('section').replaceWith(collapsed)
        } else {
          toolbar.replaceWith(collapsed)
        }

        collapsed.append(editor, next)
        editor.addEventListener(
          'focus',
          () => {
            requestAnimationFrame(() => {
              if (rebuild) {
                const section = document.createElement('section')

                collapsed.replaceWith(section)
                section.append(editor, next)
              } else {
                collapsed.replaceWith(editor, next)
              }
            })
          },
          { once: true },
        )
      },
      { once: true },
    )
  }, Boolean(process.env.REBUILD_SCOPE))
  const oldInput = await x.locator('input[type=file]').elementHandle()
  const focusSession = await ctx.newCDPSession(x)

  await focusSession.send('Emulation.setFocusEmulationEnabled', {
    enabled: false,
  })
  await p.bringToFront()
  await x.bringToFront()
  assert.equal(await oldInput.evaluate(el => el.isConnected), false)
  await x.evaluate(() => {
    document.querySelector('input[type=file]').addEventListener(
      'change',
      () => {
        setTimeout(() => {
          const preview = document.createElement('button')

          preview.dataset.testid = 'removeMedia'
          document.querySelector('section').append(preview)
        }, 900)
      },
      { once: true },
    )
  })
  const session = focusSession
  const { nodes } = await session.send('Accessibility.getFullAXTree')
  const choice = nodes.find(
    node => node.role.value === 'button' && node.name?.value === 'Rollback',
  )

  assert.ok(choice)
  const { model } = await session.send('DOM.getBoxModel', {
    backendNodeId: choice.backendDOMNodeId,
  })
  const [left, top, , , right, bottom] = model.border

  await x.mouse.click((left + right) / 2, (top + bottom) / 2)
  await x.waitForFunction(
    () => document.querySelector('input[type=file]').files.length === 1,
  )
  assert.equal(
    await x.locator('input[type=file]').evaluate(input => input.files[0].type),
    'image/png',
  )
  await x.waitForTimeout(200)
  const snapshot = await x.evaluate(() => ({
    closed: !document.querySelector('x-toolkit-picker'),
    focused: document.activeElement.matches('[contenteditable]'),
  }))

  console.log(snapshot)
  assert.deepEqual(snapshot, { closed: true, focused: true })
  await x.keyboard.type('z')
  assert.match(await x.locator('[contenteditable]').textContent(), /z/)
  await x.locator('#other').focus()
  await x.locator('[data-testid=removeMedia]').waitFor({ state: 'attached' })
  assert.equal(await x.evaluate(() => document.activeElement.id), 'other')
  const digest = await x.locator('input[type=file]').evaluate(async input => {
    const bytes = await input.files[0].arrayBuffer()

    return Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      b => b.toString(16).padStart(2, '0'),
    ).join('')
  })

  assert.equal(digest, approved[1].hash)
  await button('Remove pack').click()
  await button('Install v2').waitFor()
  await p.reload()
  await p.getByText('Fixed', { exact: true }).waitFor()
  await open()
  await button('Install v2').waitFor()
  assert.equal(await button('Save a copy').count(), 0)
  console.log(
    'M5 Chromium: previews, install, rollback, update, offline picker, PNG, deduplication and removal passed',
  )
} finally {
  await ctx.close()
}
