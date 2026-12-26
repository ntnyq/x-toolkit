import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import captions from './captions.json'
import type { Buffer } from 'node:buffer'
import type { Locale } from '../../constants/languages'

/**
 * Keep the five recommended uploads first and the alternatives last.
 */
const SCREENSHOT_ORDER = [
  'batch',
  'downloads',
  'player',
  'cleanup',
  'language',
  'reading',
  'history',
  'archives',
] as const

/**
 * Render the store listing in a separate tab without extension controls.
 * @param locale - Language shared by the screenshot and headline.
 * @param images - High-resolution extension screenshots keyed by feature.
 * @param directory - Staging directory for this language.
 */
export async function renderStore(
  locale: Locale,
  images: Map<string, Buffer>,
  directory: string,
) {
  const browser = await chromium.launch({ channel: 'chromium' })

  try {
    const page = await browser.newPage()
    const { brand, titles } = captions[locale]
    const logo = readFileSync('dist/chrome-mv3/icons/128.png').toString(
      'base64',
    )
    const template = (name: string) =>
      readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8')
        .replace('{{locale}}', () => locale)
        .replace('{{brand}}', () => brand)
        .replace('{{logo}}', () => `data:image/png;base64,${logo}`)
    const feature = template('feature')

    await page.setViewportSize({ width: 1280, height: 800 })

    for (const [index, key] of SCREENSHOT_ORDER.entries()) {
      const image = images.get(key)

      if (!image) {
        throw new Error(`Missing screenshot: ${key}`)
      }

      await page.setContent(
        feature
          .replace('{{title}}', () => titles[key])
          .replace('{{theme}}', () =>
            key === 'player' || key === 'language' ? 'dark' : 'light',
          )
          .replace(
            '{{image}}',
            () => `data:image/png;base64,${image.toString('base64')}`,
          ),
      )
      await page.screenshot({
        path: join(
          directory,
          `${String(index + 1).padStart(2, '0')}-${key}.png`,
        ),
      })
    }

    await page.setContent(template('promo'))

    for (const [name, width, height] of [
      ['small', 440, 280],
      ['marquee', 1400, 560],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.screenshot({ path: join(directory, `${name}.png`) })
    }
  } finally {
    await browser.close()
  }
}
