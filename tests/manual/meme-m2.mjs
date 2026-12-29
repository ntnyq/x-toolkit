import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'

for (const grant of [false, true]) {
  const dir = await mkdtemp(`${tmpdir()}/xtm2-`)

  await cp('dist/chrome-mv3', dir, { recursive: true })
  const mf = `${dir}/manifest.json`
  const manifest = JSON.parse(await readFile(mf, 'utf8'))

  if (grant) {
    manifest.host_permissions.push('https://pbs.twimg.com/*')
    await writeFile(mf, JSON.stringify(manifest))
  }

  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    viewport: { width: 1040, height: 750 },
  })

  try {
    const p = await ctx.newPage()

    p.on('pageerror', e => console.log('err', e.message))
    p.setDefaultTimeout(3500)
    const base = 'https://pbs.twimg.com/media/'
    const [img, quoted] = await p.evaluate(() => {
      const c = document.createElement('canvas')

      c.width = 200
      c.height = 140

      const original = c.toDataURL().split(',')[1]

      c.width = 2157
      c.height = 3835

      return [original, c.toDataURL().split(',')[1]]
    })
    const requests = []

    await ctx.route('**/*', r => {
      const url = r.request().url()

      if (url.startsWith(base)) {
        requests.push(url)

        return r.fulfill({
          body: Buffer.from(
            url.startsWith(`${base}quote?`) ? quoted : img,
            'base64',
          ),
          contentType: 'image/png',
        })
      }

      if (url === 'https://x.com/home') {
        return r.fulfill({
          contentType: 'text/html',
          body: `<style>a{display:inline-block;width:230px;height:180px;margin:15px;background:lightblue}img{width:100%;height:100%}</style><main><article><a href="/author/status/123/photo/1"><img src="${
            base
          }one?format=png&name=small"></a><a href="/author/status/123/photo/2"><img src="${
            base
          }two?format=png&name=small"></a><div data-testid=quoteTweet><a href="/quote/status/456/photo/9"><img src="${
            base
          }quote?format=png&name=small"></a></div></article></main>`,
        })
      }

      if (url.startsWith('chrome-extension:')) {
        return r.continue()
      }

      return r.abort()
    })
    await p.goto('https://x.com/home')
    const save = p.getByRole('button', { name: 'Save as meme' })

    await p.waitForSelector('x-toolkit', { state: 'attached' })
    const photo = p.locator('article a').nth(1)

    await photo.hover()
    await save.waitFor({ state: 'visible' })
    await save.click()

    if (grant) {
      await p.getByText('Added', { exact: true }).waitFor()
      assert.deepEqual(
        requests.filter(url => url.includes('name=orig')),
        [`${base}two?format=png&name=orig`],
      )
      await save.click()
      await p.getByText('Already saved', { exact: true }).waitFor()
      await p.getByRole('button', { name: 'Dismiss', exact: true }).click()
      const quote = p.locator('article a').nth(2)
      const url = await quote.locator('img').getAttribute('src')

      await quote.evaluate(a => a.replaceChildren())
      await quote.focus()
      await save.waitFor({ state: 'hidden' })
      await quote.evaluate((a, src) => {
        const i = new Image()

        a.append(i)
        i.src = src
      }, url)
      await save.waitFor()
      await quote.press('Tab')
      assert.ok(
        await save.evaluate(el => el.getRootNode().activeElement === el),
      )
      await p.keyboard.press('Enter')
      await p.getByText('Added', { exact: true }).waitFor()

      const ready = ctx.waitForEvent('page', { timeout: 5000 })

      await p.getByText('Edit image details', { exact: true }).click()
      const opts = await ready

      await opts.getByRole('dialog').waitFor({ timeout: 4500 })
      assert.equal(
        await opts.getByText('View source post').getAttribute('href'),
        'https://x.com/i/status/456',
      )
      const preview = opts.getByRole('dialog').locator('img')

      await preview.waitFor({ timeout: 4000 })
      await preview.evaluate(img => img.decode())

      for (const [width, height] of [
        [1102, 827],
        [360, 540],
      ]) {
        await opts.setViewportSize({ width, height })
        const bounds = await preview.evaluate(img => {
          const box = img.getBoundingClientRect()
          const container = img.parentElement.getBoundingClientRect()
          const dialog = img.closest('[role="dialog"]')

          return {
            height: box.height,
            parentHeight: container.height,
            bottom: box.bottom,
            formTop: dialog.querySelector('form').getBoundingClientRect().top,
            overflow: dialog.scrollWidth - dialog.clientWidth,
          }
        })

        assert.ok(
          bounds.height > 0 && bounds.height <= bounds.parentHeight + 1,
          JSON.stringify(bounds),
        )
        assert.ok(bounds.bottom <= bounds.formTop)
        assert.equal(bounds.overflow, 0)
      }

      assert.ok(requests.includes(`${base}quote?format=png&name=orig`))
    } else {
      await p
        .getByText('Allow access in the new tab to save the photo.')
        .waitFor()
      const opts = ctx
        .pages()
        .find(page => page.url().endsWith('image-access.html#memes'))

      assert.ok(opts)
      await opts.evaluate(() => {
        window.chrome.permissions.request = async () => false
      })
      await opts
        .getByRole('button', { name: 'Save as meme' })
        .click({ timeout: 4000 })
      await opts.getByRole('alert').waitFor({ timeout: 3000 })
      assert.ok(!requests.some(u => u.includes('name=orig')))
      await opts.goto(
        opts.url().replace('image-access.html#memes', 'options.html#memes'),
      )
      await opts
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          {
            name: 'local.png',
            mimeType: 'image/png',
            buffer: Buffer.from(img, 'base64'),
          },
          { timeout: 3000 },
        )
      await opts
        .getByText('local', { exact: true })
        .first()
        .waitFor({ timeout: 3000 })
    }
  } finally {
    await ctx.close()
    await rm(dir, { recursive: true, force: true })
  }
}
