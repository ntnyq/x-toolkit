import assert from 'node:assert/strict'
import { cpus, totalmem } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const dir = resolve('dist/chrome-mv3')
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const options = await context.newPage()

  await options.goto(new URL('/options.html#memes', worker.url()).href)
  const picker = options.locator('input[accept^="image/"]')

  await picker.evaluate(async input => {
    const canvas = document.createElement('canvas')

    canvas.width = 128
    canvas.height = 96
    const ctx = canvas.getContext('2d')
    const transfer = new DataTransfer()

    for (let i = 0; i < 1000; i++) {
      ctx.fillStyle = `rgb(${Math.floor(i / 256)},${i % 256},140)`
      ctx.fillRect(0, 0, 128, 96)
      const blob = await new Promise(resolve => canvas.toBlob(resolve))

      transfer.items.add(
        new File([blob], `表情-${i}.png`, { type: 'image/png' }),
      )
    }

    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await options
    .getByText('1000 images', { exact: false })
    .first()
    .waitFor({ timeout: 120000 })
  await options.close()
  const p = await context.newPage()
  const network = []

  await p.route('**/*', route => {
    const url = route.request().url()

    if (url === 'https://x.com/home') {
      return route.fulfill({
        contentType: 'text/html',
        body: '<main><section><div data-testid="tweetTextarea_0" contenteditable="true"></div><div data-testid="toolBar"><input type="file" accept="image/*" hidden></div></section></main>',
      })
    }

    if (url.startsWith('chrome-extension:')) {
      return route.continue()
    }

    network.push(url)

    return route.abort()
  })
  await p.goto('https://x.com/home')
  const trigger = p.getByRole('button', { name: 'Insert meme' })

  await trigger.waitFor({ timeout: 6000 })
  const session = await context.newCDPSession(p)
  const heap = async () => {
    await session.send('HeapProfiler.collectGarbage')

    return Math.round(
      (await session.send('Runtime.getHeapUsage')).usedSize / 1024,
    )
  }
  const before = await heap()
  const results = async (start, count, name) => {
    while (performance.now() - start < 5000) {
      const { nodes } = await session.send('Accessibility.getFullAXTree')
      const images = nodes.filter(
        node =>
          node.role.value === 'button' && node.name?.value?.startsWith('表情-'),
      )

      if (
        images.length === count
        && (!name || images[0]?.name.value === name)
      ) {
        return performance.now() - start
      }
    }

    throw new Error('No matching results')
  }
  const start = performance.now()

  await trigger.click()
  const initial = await results(start, 12)
  const latencies = []

  for (let i = 0; i < 30; i++) {
    await p.keyboard.press('ControlOrMeta+a')
    const term = `表情-${900 + i}`
    const t = performance.now()

    await p.keyboard.insertText(term)
    latencies.push(await results(t, 1, term))
  }

  await p.keyboard.press('Escape')
  const panel = p.locator('x-toolkit-picker')

  await panel.waitFor({ state: 'detached' })
  const warm = await heap()

  for (let i = 0; i < 10; i++) {
    const t = performance.now()

    await trigger.click()
    await results(t, 12)
    await p.waitForTimeout(120)
    await p.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
  }

  const after = await heap()

  latencies.sort((a, b) => a - b)
  console.log({
    cpu: cpus()[0].model,
    ramGiB: totalmem() / 2 ** 30,
    version: context.browser()?.version(),
    initial,
    p95: latencies[28],
    before,
    warm,
    after,
    externalRequests: network.length,
  })
  assert.equal(network.length, 0)
} finally {
  await context.close()
}
