import assert from 'node:assert/strict'
import { copyFile, cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'
import type { BrowserContext } from 'playwright-core'

const [previous, current] = process.argv.slice(2)

assert.ok(
  previous && current,
  'Pass two Chrome build directories from before and after editing InlineDownloadButton.vue',
)
const dir = await mkdtemp(join(tmpdir(), 'xtk-post-bar-'))
let context: BrowserContext | undefined

try {
  await cp(previous, dir, { recursive: true })
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  })
  context.setDefaultTimeout(5000)
  const page = await context.newPage()

  await page.route('https://x.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<main data-testid="primaryColumn"></main>',
    }),
  )
  await page.goto('https://x.com/home')

  for (const id of [1, 2]) {
    if (id === 2) {
      const css = 'content-scripts/content.css'

      await copyFile(join(current, css), join(dir, css))
    }

    await page.locator('main').evaluate((main, index) => {
      main.insertAdjacentHTML(
        'beforeend',
        `<article id="post${index}" style="width:320px" data-testid="tweet">
        <a href="/author/status/12345${index}"><time>now</time></a>
        <div data-testid="tweetText">test</div>
        <div role="group"><button data-testid="reply">reply</button></div>
      </article>`,
      )
    }, id)
    const post = page.locator(`#post${id}`)

    assert.equal(
      await post
        .locator('.measure')
        .evaluate(el => getComputedStyle(el).visibility),
      'hidden',
    )
    assert.equal(
      await post
        .locator('.actions')
        .evaluate(el => getComputedStyle(el).display),
      'flex',
    )
  }
} finally {
  await context?.close()
  await rm(dir, { recursive: true, force: true })
}
