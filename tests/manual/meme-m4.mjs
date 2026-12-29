import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { chromium, firefox } from 'playwright-core'

const require = createRequire(import.meta.url)
const { build } = await import(
  createRequire(require.resolve('vitest')).resolve('vite')
)
const dir = resolve('dist/chrome-mv3')

async function openLibrary() {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    viewport: { width: 360, height: 640 },
  })
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const p = await ctx.newPage()

  p.setDefaultTimeout(6000)
  p.on('pageerror', e => console.log(e.message))
  await p.goto(new URL('/options.html#memes', worker.url()).href)
  await p.getByText('ZIP backup and restore', { exact: true }).click()

  return {
    ctx,
    p,
  }
}

async function download(p, label) {
  const event = p.waitForEvent('download')

  await p.getByRole('button', { name: label, exact: true }).click()
  const zip = await event

  assert.equal(zip.suggestedFilename(), 'x-toolkit-memes.zip')

  return readFile(await zip.path())
}

async function inspect(p, buffer) {
  await p
    .locator('input[accept*=".zip"]')
    .setInputFiles({ name: 'test.zip', mimeType: 'application/zip', buffer })
  const dialog = p.getByRole('dialog')

  await dialog.waitFor()
  assert.equal(
    await dialog.evaluate(el => el.scrollWidth <= el.clientWidth),
    true,
  )

  return dialog
}

async function source() {
  const { ctx, p } = await openLibrary()

  try {
    const images = await p.evaluate(() =>
      ['png', 'jpeg', 'webp'].map((format, i) => {
        const canvas = document.createElement('canvas')

        canvas.width = 96
        canvas.height = 64
        const pen = canvas.getContext('2d')

        pen.fillStyle = ['#0066ff', '#ff6611', '#006633'][i]
        pen.fillRect(0, 0, 96, 64)

        return canvas.toDataURL(`image/${format}`).split(',')[1]
      }),
    )

    await p.locator('input[accept^="image/"]').setInputFiles(
      images.map((data, i) => ({
        name: ['blue.png', 'orange.jpeg', 'green.webp'][i],
        mimeType: ['image/png', 'image/jpeg', 'image/webp'][i],
        buffer: Buffer.from(data, 'base64'),
      })),
    )
    await p.getByText('green', { exact: true }).first().waitFor()
    await p.getByRole('button', { name: 'Groups', exact: true }).click()
    await p.getByPlaceholder('New group').fill('letters')
    await p.getByRole('button', { name: 'Create', exact: true }).click()
    await p.getByText('blue', { exact: true }).first().click()
    const editor = p.getByRole('dialog')

    await editor.getByRole('button', { name: 'letters' }).click()
    await editor.getByLabel('Tags, separated by commas').fill('sky, 海')
    await editor.getByLabel('Aliases, separated by commas').fill('你说得对')
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await p.getByRole('button', { name: 'Pin blue' }).click()
    const all = await download(p, 'Export library')

    await p.getByRole('button', { name: 'letters', exact: true }).click()
    const group = await download(p, 'Export letters')

    return {
      all,
      group,
    }
  } finally {
    await ctx.close()
  }
}

async function roundtrip(all, group) {
  const output = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: {
        entry: 'tests/manual/meme-m4-browser.ts',
        name: 'library',
        formats: ['iife'],
      },
    },
  })
  const browser = await firefox.launch({ headless: true })

  try {
    const p = await browser.newPage()

    await p.route('**/*', r =>
      r.fulfill({ body: '<main>Offline</main>', contentType: 'text/html' }),
    )
    await p.goto('http://localhost/')
    await p.addScriptTag({ content: output[0].output[0].code })
    const result = await p.evaluate(
      async ([allBytes, groupBytes]) => {
        const api = window.library
        const group = await api.previewBackup(
          new Blob([new Uint8Array(groupBytes)]),
        )
        const all = await api.previewBackup(
          new Blob([new Uint8Array(allBytes)]),
        )
        const before = await api.readLibrary()
        const counts = await api.mergeLibrary(all.groups, all.images)
        const { items, groups } = await api.readLibrary()
        const file = await api.exportBackup()

        return {
          subset: group.images.map(image => image.item.name),
          before: before.items.length,
          counts,
          groups,
          matched: api.searchMemes(items, 'nsdd').map(item => item.name),
          bytes: [...new Uint8Array(await file.arrayBuffer())],
        }
      },
      [[...all], [...group]],
    )

    assert.deepEqual(result.subset, ['blue'])
    assert.equal(result.before, 0)
    assert.deepEqual(result.counts, { added: 3, merged: 0 })
    assert.deepEqual(result.groups, ['letters'])
    assert.deepEqual(result.matched, ['blue'])
    console.log('Firefox', browser.version(), 'offline backup module passed')

    return Buffer.from(result.bytes)
  } finally {
    await browser.close()
  }
}

async function restore(bytes) {
  const { ctx, p } = await openLibrary()

  try {
    const dialog = await inspect(p, bytes)

    assert.match(await dialog.textContent(), /New 3 · Duplicates 0 · Damaged 0/)
    await p.keyboard.press('Tab')
    assert.equal(
      await dialog.evaluate(el => el.contains(document.activeElement)),
      true,
    )
    await p.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await inspect(p, bytes)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await p.getByText('blue', { exact: true }).count(), 0)
    await inspect(p, bytes)
    await dialog.getByRole('button', { name: 'Confirm merge' }).click()
    await p.getByText('Added 3 · Merged 0 · Skipped 0').waitFor()
    await p.getByText('blue', { exact: true }).first().click()
    await dialog.getByLabel('Name', { exact: true }).fill('local')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await inspect(p, bytes)
    assert.match(await dialog.textContent(), /blue → local/)
    await dialog.getByRole('button', { name: 'Confirm merge' }).click()
    await p.getByText('Added 0 · Merged 3 · Skipped 0').waitFor()
    await p.reload()
    await p.getByRole('button', { name: 'letters', exact: true }).click()
    await p.getByRole('searchbox').fill('nsdd')
    await p.getByText('local', { exact: true }).first().click()
    assert.equal(
      await dialog.getByLabel('Tags, separated by commas').inputValue(),
      'sky, 海',
    )
    assert.equal(
      await dialog.locator('img').evaluate(async img => {
        await img.decode()

        return img.naturalWidth
      }),
      96,
    )
    console.log(
      'Chromium settings export, narrow layout, cancel, fresh restore, duplicate merge and reload passed',
    )
  } finally {
    await ctx.close()
  }
}

const { all, group } = await source()

await restore(await roundtrip(all, group))
