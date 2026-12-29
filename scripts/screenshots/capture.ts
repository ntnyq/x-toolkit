import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import captions from './captions.json'
import type { Buffer } from 'node:buffer'
import type { Page } from 'playwright-core'
import type { Locale } from '../../constants/languages'
import type { WEB_SCREENSHOTS } from './assets'

/**
 * Keep both posts and the floating panel visible at the same time.
 */
const CAPTURE_VIEWPORT = { width: 960, height: 890 }

/**
 * Open the real content script against a local timeline in an isolated profile.
 * @param page - Tab used for the entire walkthrough.
 * @param locale - Language of the two sample posts.
 */
async function openTimeline(page: Page, locale: Locale) {
  const { train, meadow } = captions[locale]
  const body = readFileSync(new URL('./posts.html', import.meta.url), 'utf8')
    .replace('{{train}}', () => train)
    .replace('{{meadow}}', () => meadow)

  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url())

    if (url.href === 'https://x.com/haru_film') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
    }

    if (url.hostname === 'pbs.twimg.com') {
      const name = url.pathname.includes('Train') ? 'train' : 'meadow'

      return route.fulfill({
        path: resolve('site/public/landing', `${name}.webp`),
      })
    }

    return route.abort()
  })
  await page.goto('https://x.com/haru_film')
  await page.locator('x-toolkit button[aria-expanded]').waitFor()
}

/**
 * Seed five visits only after the extension has created its history schema.
 * @param page - Extension tab in a disposable Chromium profile.
 */
async function openHistory(page: Page) {
  await page.waitForFunction(async () =>
    (await indexedDB.databases()).some(
      db => db.name === 'x-toolkit-browsing-history',
    ),
  )
  await page.evaluate(async () => {
    const request = indexedDB.open('x-toolkit-browsing-history')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.addEventListener('success', () => resolve(request.result))
      request.addEventListener('error', () => reject(request.error))
    })
    const transaction = db.transaction(['meta', 'visits'], 'readwrite')
    const viewerId = '1234567'

    transaction.objectStore('meta').put({
      viewerId,
      handle: 'sky_notes',
      enabled: true,
      paused: false,
      excerpts: true,
      playback: true,
      days: 30,
      revision: 1,
    })
    const posts = [
      ['haru_film', 'Mt. Fuji 🌸'],
      ['walk_daily', 'Alpine meadow 🌿'],
      ['haru_film', 'Kyoto · 35mm'],
      ['blue_hour', 'Tokyo at dusk'],
      ['walk_daily', 'Spring in Japan'],
    ]

    for (const [index, [author, excerpt]] of posts.entries()) {
      // Space sample visits 26 minutes apart, starting 12 minutes ago.
      const last = Date.now() - 60000 * (12 + index * 26)

      transaction.objectStore('visits').put({
        viewerId,
        postId: String(123456789 + index),
        author,
        excerpt,
        media: [
          index % 2 ? { kind: 'photo' } : { kind: 'video', durationMs: 24000 },
        ],
        source: 'home',
        first: last,
        last,
        day: new Date(last).toLocaleDateString('sv-SE'),
      })
    }

    await new Promise<void>((resolve, reject) => {
      transaction.addEventListener('complete', () => resolve())
      transaction.addEventListener('abort', () => reject(transaction.error))
    })
    db.close()
  })
  await page.reload()
  await page.getByRole('combobox').first().click()
  await page.getByRole('option').filter({ hasText: 'sky_notes' }).click()
  await page.getByText('Mt. Fuji 🌸', { exact: true }).waitFor()
  await page.locator('header h1').click()
}

/**
 * Capture one run without sharing settings or visits between locales.
 * @param locale - Extension interface language.
 * @param videoDir - Temporary recording directory, omitted for stills.
 * @returns PNG images and the recording path when video was requested.
 */
export async function capture(locale: Locale, videoDir?: string) {
  const extension = resolve('dist/chrome-mv3')
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: CAPTURE_VIEWPORT,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
    deviceScaleFactor: videoDir ? 1 : 2,
    recordVideo: videoDir
      ? { dir: videoDir, size: CAPTURE_VIEWPORT }
      : undefined,
    colorScheme: 'light',
  })

  try {
    const worker =
      context.serviceWorkers()[0]
      ?? (await context.waitForEvent('serviceworker'))
    const setup = await context.newPage()

    await setup.goto(new URL('options.html#appearance', worker.url()).href)
    await setup.locator('#interface-language').click()
    await setup.locator(`[role=option] [lang="${locale}"]`).click()
    await setup.locator(`#interface-language [lang="${locale}"]`).waitFor()
    const page = await context.newPage()

    page.setDefaultTimeout(10000)
    const images = new Map<string, Buffer>()
    const pause = (duration = 1300) =>
      page.waitForTimeout(videoDir ? duration : 300)
    const open = async (path: string) => {
      await page.goto(new URL(path, worker.url()).href)
      await page.locator('body :is(h1,button):visible').first().waitFor()
    }
    const snapshot = async (
      name: (typeof WEB_SCREENSHOTS)[number],
      height = CAPTURE_VIEWPORT.height,
    ) => {
      await page.mouse.move(2, 2)
      await pause()

      if (!videoDir) {
        images.set(
          name,
          await page.screenshot({
            clip: { x: 0, y: 0, width: CAPTURE_VIEWPORT.width, height },
            animations: 'disabled',
          }),
        )
      }
    }
    const enable = async () => {
      const control = page.getByRole('switch').first()

      if ((await control.getAttribute('aria-checked')) !== 'true') {
        await control.click()
      }

      await pause(550)
    }

    await openTimeline(page, locale)
    await pause()
    await page.locator('x-toolkit button[aria-expanded]').click()
    const panel = page.locator('x-toolkit section')
    const checkbox = panel.getByRole('checkbox').last()

    await checkbox.waitFor()
    await panel.locator('header h1').click()
    await snapshot('batch')

    if (videoDir) {
      await checkbox.click()
      await pause(850)
      await checkbox.click()
      await pause()
    }

    // Include the post action settings and filename preview in the same still.
    if (!videoDir) {
      await page.setViewportSize({ ...CAPTURE_VIEWPORT, height: 1360 })
    }

    await open('options.html#downloads')
    await pause()
    await page.locator('#default-quality').click()
    await page.getByRole('option').first().waitFor()
    await snapshot('downloads', 1360)

    if (videoDir) {
      await page.getByRole('option').nth(1).click()
      await pause()
    } else {
      await page.keyboard.press('Escape')
      await page.setViewportSize(CAPTURE_VIEWPORT)
    }

    await page.emulateMedia({ colorScheme: 'dark' })
    await open('options.html#player')
    await pause()
    await enable()
    await page.getByText('1.5×', { exact: true }).first().click()
    await snapshot('player')
    await page.emulateMedia({ colorScheme: 'light' })
    await open('options.html#reading')
    await enable()
    await snapshot('reading')
    await open('options.html#interface-cleanup')
    const cleanup = page.locator('#cleanup-heading button:visible').first()

    await cleanup.waitFor()
    await snapshot('cleanup')

    if (videoDir) {
      await cleanup.click()
      await pause()
    }

    await open('options.html#appearance')
    await pause()
    await page.emulateMedia({ colorScheme: 'dark' })
    await snapshot('appearance', 870)
    const language = page.locator('#interface-language')

    await language.click()
    await page.getByRole('option').first().waitFor()
    await snapshot('language', 870)

    if (videoDir) {
      const alternate = locale === 'en' ? 'zh-CN' : 'en'

      await page.locator(`[role=option] [lang="${alternate}"]`).click()
      await pause()
      await language.click()
      await pause(600)
      await page.locator(`[role=option] [lang="${locale}"]`).click()
      await pause()
    } else {
      await page.keyboard.press('Escape')
      await page.emulateMedia({ colorScheme: 'light' })
    }

    await open('welcome.html')

    if (videoDir) {
      await pause(2400)
    } else {
      await snapshot('welcome', 770)
      await open('archive.html')
      await snapshot('archives', 836)
      await open('browsing-history.html')
      await openHistory(page)
      await snapshot('history', 835)
    }

    return {
      images,
      recording: await page.video()?.path(),
    }
  } finally {
    await context.close()
  }
}
