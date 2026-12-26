import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { LOCALES } from '../../constants/languages'
import { capture } from './capture'
import { renderStore } from './store'
import type { Locale } from '../../constants/languages'

/**
 * Run workspace tools through the same pnpm installation that launched this script.
 * @param args - pnpm subcommand and arguments.
 */
function runPackageCommand(...args: string[]) {
  execFileSync('pnpm', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
}

/**
 * Match the music bed to the actual recording length, including slower runs.
 * @param recording - Finalized Playwright WebM file.
 * @param output - Destination for the H.264 and AAC streams.
 */
function encodeVideo(recording: string, output: string) {
  // Skip Chromium’s blank startup frames during the opening 1.3-second hold.
  const start = 0.6
  const duration =
    Number(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'csv=p=0',
          recording,
        ],
        { encoding: 'utf8' },
      ),
    ) - start

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Missing recording duration')
  }

  // Give the closing welcome screen a two-second fade without cutting any frames.
  const fade = Math.max(0, duration - 2)

  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-ss',
      String(start),
      '-i',
      recording,
      '-stream_loop',
      '-1',
      '-i',
      'scripts/screenshots/music.m4a',
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-t',
      String(duration),
      '-af',
      `volume=-3dB,afade=t=in:d=0.4,afade=t=out:st=${fade}:d=2`,
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '16',
      '-movflags',
      '+faststart',
      output,
    ],
    { stdio: 'inherit' },
  )
}

/**
 * Generate only the selected formats and publish after all languages succeed.
 */
async function main() {
  const {
    values: { locale, only, help, concurrency },
  } = parseArgs({
    options: {
      concurrency: { type: 'string', default: '2' },
      locale: { type: 'string' },
      only: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })

  if (help) {
    console.info(
      `pnpm screenshots [--locale ${LOCALES.join('|')}] [--only web|store|video] [--concurrency 2]`,
    )

    return
  }

  const limit = Number(concurrency)

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('Expected --concurrency to be a positive integer')
  }

  if (only !== undefined && !['web', 'store', 'video'].includes(only)) {
    throw new Error('Expected --only web, store or video')
  }

  const languages = LOCALES.filter(
    lang => locale === undefined || lang === locale,
  )

  if (!languages.length) {
    throw new Error(`Unsupported locale for this target: ${locale}`)
  }

  const video = !only || only === 'video'

  if (video) {
    try {
      execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
      execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    } catch (error) {
      throw new Error(
        'Install FFmpeg with ffprobe and libx264 to record video, or use --only web or --only store.',
        { cause: error },
      )
    }
  }

  runPackageCommand(
    'exec',
    'playwright-core',
    'install',
    'chromium',
    '--no-shell',
  )
  runPackageCommand('build')
  const temporary = mkdtempSync(join(tmpdir(), 'x-toolkit-'))
  const output = join(temporary, 'screenshots')

  try {
    const captureLanguage = async (lang: Locale) => {
      const directory = join(output, 'chrome-store', lang)

      if (only !== 'web') {
        mkdirSync(directory, { recursive: true })
      }

      if (only !== 'video') {
        console.info(`[${lang}] Capturing screenshots`)
        const { images } = await capture(lang)

        if (only !== 'store') {
          const web = join(output, 'web', lang)

          mkdirSync(web, { recursive: true })

          for (const [name, png] of images) {
            await sharp(png)
              .webp(
                name === 'batch'
                  ? { quality: 90, smartSubsample: true }
                  : { lossless: true },
              )
              .toFile(join(web, `${name}.webp`))
          }
        }

        if (only !== 'web') {
          await renderStore(lang, images, directory)
        }
      }

      if (video) {
        console.info(`[${lang}] Recording walkthrough`)
        const { recording } = await capture(
          lang,
          join(temporary, 'recordings', lang),
        )

        if (!recording) {
          throw new Error('Playwright did not produce a recording')
        }

        return {
          recording,
          directory,
        }
      }

      return undefined
    }

    // Settle the entire batch before starting more browsers or removing profiles.
    const results = []

    for (let index = 0; index < languages.length; index += limit) {
      const batch = languages.slice(index, index + limit)

      results.push(...(await Promise.allSettled(batch.map(captureLanguage))))
    }

    // Wait for every browser to close before encoding or removing temporary files.
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason
      }

      if (result.value) {
        encodeVideo(
          result.value.recording,
          join(result.value.directory, 'demo.mp4'),
        )
      }
    }

    cpSync(output, 'screenshots', { recursive: true })
    console.info('Updated screenshots/')
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

await main()
