import { copyFileSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { LOCALES } from '../constants/languages'
import { WEB_SCREENSHOTS } from './screenshots/assets'

/**
 * The homepage includes videos while the documentation includes theme previews.
 */
const includeVideos = process.argv.includes('--videos')

/**
 * Resolve paths relative to the workspace even when invoked from a subpackage.
 */
const root = resolve(import.meta.dirname, '..')

/**
 * Only the selected site's generated screenshots are replaced.
 */
const target = join(root, includeVideos ? 'site' : 'docs', 'public/screenshots')

/**
 * Map generated destinations to required sources before clearing previous output.
 */
const sources = new Map<string, string>()

for (const locale of LOCALES) {
  for (const name of WEB_SCREENSHOTS) {
    const file = join(locale, `${name}.webp`)

    sources.set(join(target, file), join(root, 'screenshots/web', file))
  }

  if (includeVideos) {
    const file = join(locale, 'demo.mp4')

    sources.set(
      join(target, file),
      join(root, 'screenshots/chrome-store', file),
    )
  }
}

if (!includeVideos) {
  for (const file of [
    'shadcn-select-settings-narrow.png',
    'shadcn-select-shadow-panel.png',
    'shadcn-settings-narrow-dark.png',
    'shadcn-shadow-panel.png',
  ]) {
    sources.set(join(target, file), join(root, 'docs/screenshots', file))
  }
}

for (const source of sources.values()) {
  const stat = statSync(source, { throwIfNoEntry: false })

  if (!stat?.isFile() || !stat.size) {
    throw new Error(`Missing or empty screenshot asset: ${source}`)
  }
}

rmSync(target, { recursive: true, force: true })

for (const [destination, source] of sources) {
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(source, destination)
}
