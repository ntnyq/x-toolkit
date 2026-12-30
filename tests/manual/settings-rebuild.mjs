import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'

const root = await mkdtemp(resolve('dist/settings-test-'))
const dir = resolve(root, 'chrome-mv3')

await cp('dist/chrome-mv3', dir, { recursive: true })
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})

try {
  context.setDefaultTimeout(8000)
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const url = new URL('/options.html', worker.url()).href
  const previous = await context.newPage()
  const page = await context.newPage()

  await previous.goto(url)
  await previous.getByRole('link', { name: 'Meme library' }).waitFor()
  await page.goto(`${url}#memes`)
  const ready = page.getByRole('button', { name: 'Import image' })

  await ready.waitFor()
  const libraryChunks = async () =>
    (await readdir(resolve(dir, 'chunks'))).filter(name =>
      name.startsWith('MemeSettings-'),
    )
  const oldChunks = await libraryChunks()
  const oldEntry = await readFile(resolve(dir, 'options.html'), 'utf8')
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { build } from 'wxt'; await build({outDir:process.argv[1]})`,
      root,
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        WXT_MEME_PACK_URL: 'https://cdn.example.org/meme-packs/',
      },
    },
  )
  const result = new Promise(resolveExit =>
    child.on('exit', code => {
      resolveExit(code)
    }),
  )
  const failures = []
  let checks = 0

  while (child.exitCode === null && child.signalCode === null) {
    try {
      await readFile(resolve(dir, 'options.html'))
      await page.reload({ waitUntil: 'domcontentloaded' })
      await ready.waitFor({ timeout: 2500 })
      checks++
    } catch (error) {
      failures.push(error.message.split('\n')[0])

      try {
        await page.goto(`${url}#memes`)
      } catch {}
    }
  }

  assert.equal(await result, 0)
  console.log({ checks, failures: [...new Set(failures)] })
  assert.equal(failures.length, 0)
  assert.ok(checks > 0)
  assert.notEqual(
    await readFile(resolve(dir, 'options.html'), 'utf8'),
    oldEntry,
  )
  assert.ok((await libraryChunks()).some(name => oldChunks.includes(name)))
  await previous.getByRole('link', { name: 'Meme library' }).click()
  await previous.getByRole('button', { name: 'Import image' }).waitFor()
  console.log('Existing settings tab opened the library after rebuild')
} finally {
  await context.close()
  await rm(root, { recursive: true, force: true })
}
