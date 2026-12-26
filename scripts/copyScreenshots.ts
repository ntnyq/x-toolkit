import { cpSync, readdirSync } from 'node:fs'
import process from 'node:process'

/**
 * The homepage includes walkthroughs in every extension language.
 * The documentation site only needs screenshots.
 */
const includeVideos = process.argv.includes('--videos')

/**
 * Directory names use the language tags of the extension.
 */
const SCREENSHOT_LOCALES = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko'] as const

for (const locale of SCREENSHOT_LOCALES) {
  const directory = `public/screenshots/${locale}`

  cpSync(new URL(`../screenshots/web/${locale}/`, import.meta.url), directory, {
    recursive: true,
  })

  if (includeVideos) {
    cpSync(
      new URL(
        `../screenshots/chrome-store/${locale}/demo.mp4`,
        import.meta.url,
      ),
      `${directory}/demo.mp4`,
    )
  }
}

// The theme migration guide links to the original component previews.
if (!includeVideos) {
  for (const file of readdirSync('screenshots')) {
    if (file.startsWith('shadcn-') && file.endsWith('.png')) {
      cpSync(`screenshots/${file}`, `public/screenshots/${file}`)
    }
  }
}
