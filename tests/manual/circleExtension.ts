import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import {
  launchIdleBrowser,
  readCircleMemory,
  traceCircleMemory,
} from './circleMemory'

declare const chrome: {
  runtime: {
    sendMessage: (
      message: unknown,
    ) => Promise<{ ranking: unknown[]; participants: number }>
  }
}
const directory = await mkdtemp(join(tmpdir(), 'xtk-bench-'))
const extension = join(directory, 'extension')
const profile = join(directory, 'profile')

const limit = process.argv.includes('--large') ? 1000 : 200
const moving = process.argv.includes('--moving')
const longRun = moving || process.argv.includes('--long')
const native = process.argv.includes('--native')
const iterations = longRun ? 100 : 20

try {
  await cp('dist/chrome-mv3', extension, { recursive: true })
  await build({
    entryPoints: ['tests/manual/circleFixtures.ts'],
    bundle: true,
    alias: { '~': process.cwd() },
    globalName: 'fixtures',
    outfile: join(extension, 'fixtures.js'),
  })
  await writeFile(
    join(extension, 'fixtures.html'),
    '<script src="fixtures.js"></script>',
  )
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      headless: true,
      channel: 'chromium',
      args: [
        '--js-flags=--expose-gc',
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    })

  let context = await launch()
  let idle: Awaited<ReturnType<typeof launchIdleBrowser>> | undefined

  try {
    const initialWorker =
      context.serviceWorkers()[0]
      ?? (await context.waitForEvent('serviceworker'))
    const url = (path: string) => new URL(path, initialWorker.url()).href
    const setup = await context.newPage()

    await setup.goto(url('/fixtures.html'))
    await setup.evaluate('fixtures.seed(true)')
    const interval = await setup.evaluate<number>('fixtures.EVENT_INTERVAL_MS')
    const query = (await setup.evaluate('fixtures.query')) as {
      ownerId: string
      range: { startMs: number; endMs: number }
    }

    await context.close()

    if (process.argv.includes('--idle')) {
      idle = await launchIdleBrowser(profile, extension)
    }

    context = idle?.context ?? (await launch())
    const worker =
      context.serviceWorkers()[0]
      ?? (await context.waitForEvent('serviceworker', { timeout: 10000 }))

    const welcome = url('/welcome.html')

    await delay(500)

    await Promise.all(
      context
        .pages()
        .filter(page => page.url() === welcome)
        .map(page => page.close()),
    )
    const trace = native ? await traceCircleMemory(context) : undefined

    async function collect(stage: string) {
      await worker.evaluate('gc()')
      await Promise.all(context.pages().map(page => page.evaluate('gc()')))
      await delay(500)

      assert.ok(!context.pages().some(page => page.url() === welcome))
      const memory = readCircleMemory(profile)

      console.info('memory', JSON.stringify({ stage, ...memory }))
      await trace?.sample(stage)

      return memory.rssMiB
    }

    const baseline = await collect('baseline')
    const pages = await Promise.all(
      Array.from({ length: 4 }, () => context.newPage()),
    )
    const start = performance.now()

    await Promise.all(
      pages.map(async (page, index) => {
        await page.setViewportSize({
          width: index === 0 ? 390 : 1280,
          height: 850,
        })
        await page.goto(url('/interaction-circle.html'))
        await page.locator('canvas').waitFor({ timeout: 15000 })
        await page.waitForFunction(
          () => document.querySelector('canvas')!.width > 1,
        )
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        )
      }),
    )
    const renderFourMs = performance.now() - start
    const sizes = await Promise.all(
      pages.map(page =>
        page.$eval('canvas', canvas => ({
          width: canvas.width,
          height: canvas.height,
          displayed: canvas.getBoundingClientRect().width,
          density: window.devicePixelRatio,
        })),
      ),
    )
    const canvasMiB =
      sizes.reduce((sum, size) => sum + size.width * size.height * 4, 0)
      / 1048576

    for (const size of sizes) {
      assert.equal(size.width, size.height)
      assert.equal(
        size.width,
        Math.min(1280, Math.ceil(size.displayed * size.density)),
      )
    }

    console.info({
      renderFourMs,
      canvasMiB,
      sizes,
      baseline,
      opened: await collect('opened'),
    })

    for (const scenario of longRun
      ? ['same', 'excluded', moving ? 'moving' : 'changing']
      : ['same', 'excluded']) {
      const times: number[] = []

      for (let i = 0; i <= iterations; i++) {
        const endMs = query.range.endMs - 37 * i * interval
        const range =
          scenario === 'moving'
            ? { startMs: endMs - 1 - 39999 * interval, endMs }
            : scenario === 'changing'
              ? { ...query.range, endMs: query.range.endMs + i + 1 }
              : query.range
        const before = performance.now()

        await Promise.all(
          pages.map(async (page, index) => {
            const result = await page.evaluate(
              async message => {
                const reply = await chrome.runtime.sendMessage({
                  ...message,
                  requestId: crypto.randomUUID(),
                })

                return [reply.participants, reply.ranking.length]
              },
              {
                ...query,
                range,
                type: 'circle-query',
                limit,
                excludedIds: scenario === 'excluded' ? [String(index + 2)] : [],
              },
            )

            assert.deepEqual(result, [
              scenario === 'moving' ? 40000 : 50000,
              limit,
            ])
          }),
        )

        if (i) {
          times.push(performance.now() - before)
        }
      }

      times.sort((a, b) => a - b)
      console.info({
        scenario,
        limit,
        medianMs: times[iterations / 2 - 1],
        p95Ms: times[iterations * 0.95 - 1],
        p99Ms: times[Math.ceil(iterations * 0.99) - 1],
        maxMs: times.at(-1),
        rssMiB: readCircleMemory(profile).rssMiB,
        afterGcMiB: await collect(scenario),
      })
    }

    const narrow = pages[0]!

    await narrow.setViewportSize({ width: 360, height: 650 })
    await narrow.waitForFunction(() => {
      const canvas = document.querySelector('canvas')!

      return (
        canvas.width
        === Math.min(
          1280,
          Math.ceil(
            canvas.getBoundingClientRect().width * window.devicePixelRatio,
          ),
        )
      )
    })
    await Promise.all(pages.map(page => page.close()))
    console.info({ closed: await collect('closed') })

    if (longRun) {
      const address = url('/interaction-circle.html')
      const durations = []

      for (let cycle = 1; cycle <= 12; cycle++) {
        const started = performance.now()
        const page = await context.newPage()

        await page.goto(address)
        await page.waitForFunction(
          () => (document.querySelector('canvas')?.width ?? 0) > 1,
        )
        const response = await page.evaluate(
          async message => {
            const reply = await chrome.runtime.sendMessage(message)

            return [reply.participants, reply.ranking.length]
          },
          { ...query, type: 'circle-query', limit: 50 },
        )

        assert.deepEqual(response, [50000, 50])
        await page.close()
        assert.ok(!context.pages().some(p => p.url() === address))
        durations.push(performance.now() - started)

        if (cycle % 4 === 0) {
          await collect(`cycle${cycle}`)
        }
      }

      console.info('cyclesMs', JSON.stringify(durations))
      await delay(5500)
      await collect('idle')
    }

    await trace?.finish()
    await idle?.disconnect()
  } finally {
    if (idle) {
      await idle.stop()
    } else {
      await context.close()
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
