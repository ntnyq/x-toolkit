import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  locale: 'en-US',
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  context.setDefaultTimeout(5000)
  const page = await context.newPage()

  await page.route('https://x.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: `<main data-testid="primaryColumn"><article data-testid="tweet">
      <a href="/author/status/123456"><time>now</time></a>
      <div data-testid="tweetText">Preview test</div>
      <div role="group"><button data-testid="reply">reply</button></div>
    </article></main>`,
    }),
  )
  await page.goto('https://x.com/home')
  await page.locator('.actions').waitFor()
  await page.getByRole('button', { name: 'Share card' }).click()
  await page.getByText('Layout', { exact: true }).click()
  const canvas = page.locator('figure canvas')

  await canvas.waitFor()
  const slider = page.getByRole('slider').first()

  await slider.waitFor()

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 })
    const result = await slider.evaluate(async control => {
      const dialog = control.closest('[role="dialog"]')!
      const image = dialog.querySelector('canvas')!
      const initial = image.width
      const status = dialog.querySelector('footer span')!
      const label = status.textContent
      const changes = new Set<string>()
      const observer = new MutationObserver(() => {
        if (getComputedStyle(image).display === 'none') {
          changes.add('canvas')
        }

        if (!dialog.querySelector('.bar small')?.textContent) {
          changes.add('size')
        }

        if (!dialog.querySelector('nav span')?.textContent) {
          changes.add('page')
        }

        if (status.textContent !== label) {
          changes.add('status')
        }
      })

      observer.observe(dialog, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      })

      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) {
        control.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true }),
        )
        await new Promise(requestAnimationFrame)
      }

      observer.disconnect()

      return {
        changes: [...changes],
        delta: image.width - initial,
      }
    })

    assert.equal(result.delta, 100)
    assert.deepEqual(result.changes, [])
    await page.locator('#save:enabled').waitFor()
  }
} finally {
  await context.close()
}
