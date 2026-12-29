import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'
import { encodeGif } from '@ntnyq/gifkit'
import { readGifInfo } from '@ntnyq/gifkit/decode'
import { chromium } from 'playwright-core'

const width = 320
const height = 180
const frames = Array.from({ length: 24 }, (_, i) => {
  const angle = (2 * Math.PI * i) / 24
  const x = 160 + 94 * Math.cos(angle)
  const y = 90 + 44 * Math.sin(angle)
  const indices = Uint8Array.from({ length: width * height }, (_, j) => {
    const a = j % width
    const b = Math.floor(j / width)

    if (Math.hypot(a - x, b - y) < 15) {
      return 2
    }

    if (Math.hypot(a - 160, b - 90) < 25) {
      return 3
    }

    return Math.abs(Math.hypot((a - 160) / 94, (b - 90) / 44) - 1) < 0.017
      ? 1
      : 0
  })

  return {
    indices,
    delayMs: 80,
  }
})
const buffer = Buffer.from(
  encodeGif(frames, {
    width,
    height,
    loop: 0,
    globalPalette: {
      colors: Uint8Array.of(
        12,
        24,
        52,
        70,
        102,
        144,
        63,
        226,
        213,
        251,
        180,
        67,
      ),
    },
  }),
)
const name = 'xtkOrbitM7'
const file = { name: `${name}.gif`, mimeType: 'image/gif', buffer }
const dir = resolve('dist/chrome-mv3')

if (process.env.M7_SAMPLE) {
  await writeFile(process.env.M7_SAMPLE, buffer, { flag: 'wx' })
}

async function openLibrary() {
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    viewport: { width: 360, height: 640 },
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  })

  ctx.setDefaultTimeout(5500)
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const p = await ctx.newPage()

  await p.goto(new URL('/options.html#memes', worker.url()).href)
  await p.getByText('ZIP backup and restore', { exact: true }).click()

  return {
    ctx,
    p,
  }
}

async function source() {
  const { ctx, p } = await openLibrary()

  try {
    const input = p.locator('input[accept*="image/gif"]')

    await input.setInputFiles(file)
    await p.getByText(name, { exact: true }).first().waitFor()
    await input.setInputFiles(file)
    await p.getByText(/Already saved/).waitFor({ state: 'attached' })
    await p.getByText('GIF', { exact: true }).waitFor()
    await p.getByText(name, { exact: true }).first().click()
    const dialog = p.getByRole('dialog')
    const img = dialog.locator('img')
    const original = await img.evaluate(async el =>
      Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer())),
    )

    assert.deepEqual(Buffer.from(original), buffer)
    const before = await img.screenshot({ animations: 'allow' })

    await p.waitForTimeout(250)
    assert.notDeepEqual(await img.screenshot({ animations: 'allow' }), before)
    await dialog.getByRole('button', { name: 'Stop GIF' }).click()
    await dialog.getByRole('button', { name: 'Play GIF' }).waitFor()
    await p.waitForFunction(
      async () =>
        (await fetch(document.querySelector('[role=dialog] img').src)).type
        === 'image/webp',
    )
    await dialog.getByRole('button', { name: 'Play GIF' }).click()
    await dialog.getByRole('button', { name: 'Stop GIF' }).waitFor()
    await p.keyboard.press('Escape')
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.getByText(name, { exact: true }).first().click()
    await dialog.getByRole('button', { name: 'Play GIF' }).waitFor()
    await p.keyboard.press('Escape')
    const download = p.waitForEvent('download')

    await p.getByRole('button', { name: 'Export library' }).click()
    console.log(
      'GIF import, duplicate, playback, stop, reduced motion and export passed',
    )

    return await readFile(await (await download).path())
  } finally {
    await ctx.close()
  }
}

async function restore(archive) {
  const { ctx, p } = await openLibrary()

  try {
    await p.locator('input[accept*=".zip"]').setInputFiles({
      name: 'm7.zip',
      mimeType: 'application/zip',
      buffer: archive,
    })
    await p.getByRole('button', { name: 'Confirm merge' }).click()
    await p.getByText('Added 1 · Merged 0 · Skipped 0').waitFor()
    await p.reload()
    await p.getByText('GIF', { exact: true }).waitFor()
    const x = await ctx.newPage()
    const row =
      '<section><div data-testid="tweetTextarea_0" contenteditable="true"></div><div data-testid="toolBar"><input type="file" accept="image/png,image/jpeg,image/gif" hidden></div></section>'

    await x.route('https://x.com/home', r =>
      r.fulfill({ contentType: 'text/html', body: `<main>${row}</main>` }),
    )
    await ctx.setOffline(true)

    for (const mode of ['picker', 'shortcut', 'blocked']) {
      await x.goto('https://x.com/home')
      await x.getByRole('button', { name: 'Insert meme' }).waitFor()
      await x.locator('[contenteditable]').click()

      if (mode === 'blocked') {
        await x.locator('input').evaluate(el => (el.accept = 'image/png'))
      }

      if (mode === 'shortcut') {
        await x.keyboard.type(`:${name}`)
      } else {
        await x.getByRole('button', { name: 'Insert meme' }).click()
      }

      const session = await ctx.newCDPSession(x)
      let choice

      for (let i = 0; i < 40 && !choice; i++) {
        const { nodes } = await session.send('Accessibility.getFullAXTree')

        choice = nodes.find(
          n => n.role.value === 'button' && n.name.value === `${name} GIF`,
        )

        if (!choice) {
          await x.waitForTimeout(50)
        }
      }

      assert.ok(choice, mode)
      await x.keyboard.press('Enter')

      if (mode === 'blocked') {
        await x.waitForTimeout(350)
        assert.equal(
          await x.locator('input').evaluate(el => el.files.length),
          0,
        )
        assert.ok(
          (await session.send('Accessibility.getFullAXTree')).nodes.some(
            n => n.name?.value === 'Download image',
          ),
        )
        continue
      }

      await x.waitForFunction(
        () => document.querySelector('input').files.length === 1,
      )
      const result = await x.locator('input').evaluate(async el => {
        const f = el.files[0]

        return {
          name: f.name,
          type: f.type,
          bytes: Array.from(new Uint8Array(await f.arrayBuffer())),
        }
      })

      assert.equal(result.name, 'meme.gif')
      assert.equal(result.type, 'image/gif')
      assert.deepEqual(Buffer.from(result.bytes), buffer)
      const info = readGifInfo(buffer)

      assert.equal(info.frames.length, 24)
      assert.equal(info.loop, 0)
      assert.ok(info.frames.every(f => f.delayMs === 80))
      await x.evaluate(() => {
        const video = document.createElement('video')

        video.src = 'blob:test'
        document.querySelector('section').append(video)
      })
      await x.waitForFunction(
        () => !document.querySelector('[contenteditable]').textContent,
      )
      await session.detach()
    }

    console.log(
      'Fresh ZIP restore, offline picker, shortcut, original GIF bytes and static-only fallback passed',
    )
  } finally {
    await ctx.close()
  }
}

await restore(await source())

async function inlineImport() {
  const { ctx, p } = await openLibrary()

  const temp = await mkdtemp(resolve(tmpdir(), 'm7-picker-'))
  const path = resolve(temp, file.name)

  try {
    await writeFile(path, buffer)
    await p.getByRole('button', { name: 'Groups', exact: true }).click()
    await p.getByPlaceholder('New group').fill('all')
    await p.getByRole('button', { name: 'Create', exact: true }).click()
    await p.getByRole('button', { name: 'all', exact: true }).waitFor()
    const x = await ctx.newPage()
    const session = await ctx.newCDPSession(x)
    const row =
      '<section><div aria-describedby="placeholder-test" data-testid="tweetTextarea_0" contenteditable="true">draft</div><div data-testid="toolBar"><input type="file" accept="image/*" hidden></div></section>'

    await x.route('https://x.com/home', r =>
      r.fulfill({
        contentType: 'text/html',
        body: `<main data-testid="primaryColumn">${row}</main>`,
      }),
    )
    await x.goto('https://x.com/home')
    await x.locator('[contenteditable]').click()
    await x.getByRole('button', { name: 'Insert meme' }).click()
    const find = async (role, name) => {
      let nodes

      for (let n = 0; n < 40; n++) {
        nodes = (await session.send('Accessibility.getFullAXTree')).nodes
        const match = nodes.find(
          node => node.role.value === role && node.name?.value === name,
        )

        if (match) {
          return match
        }

        await x.waitForTimeout(50)
      }

      console.log(
        nodes
          .filter(n => n.name?.value)
          .map(n => [n.role.value, n.name.value])
          .slice(0, 25),
      )

      throw new Error(name)
    }
    const click = async (role, name) => {
      const node = await find(role, name)
      const { model } = await session.send('DOM.getBoxModel', {
        backendNodeId: node.backendDOMNodeId,
      })
      const [left, top, , , right, bottom] = model.border

      assert.ok(left >= 0 && right <= 360 && top >= 0 && bottom <= 640)
      await x.mouse.click((left + right) / 2, (top + bottom) / 2)
    }

    await click('combobox', 'Groups')
    await find('option', 'Ungrouped')
    await x.keyboard.press('Escape')
    await x.waitForTimeout(180)
    await find('button', 'Import image')
    await click('combobox', 'Groups')
    await click('option', 'all')
    await x.waitForTimeout(250)

    for (const message of ['Added', 'Already saved']) {
      const chooser = x.waitForEvent('filechooser')

      await click('button', 'Import image')
      await (await chooser).setFiles(path)
      await find('StaticText', message)
      await find('button', `${name} GIF`)
      assert.equal(await x.locator('input').evaluate(el => el.files.length), 0)
      assert.equal(await x.locator('[contenteditable]').textContent(), 'draft')
    }

    await click('combobox', 'Groups')
    await click('option', 'Ungrouped')
    await find('button', `${name} GIF`)
    await x.evaluate(() => {
      document.addEventListener(
        'pointerdown',
        () => {
          const input = document.querySelector('input[type=file]')

          input.replaceWith(input.cloneNode(true))
        },
        { capture: true, once: true },
      )
    })
    await click('button', `${name} GIF`)
    await x.waitForFunction(
      () => document.querySelector('input').files.length === 1,
    )
    assert.equal(
      await x.locator('input').evaluate(el => el.files[0].type),
      'image/gif',
    )
    console.log(
      'Inline import, duplicate, group filtering and independent attachment passed',
    )
  } finally {
    await ctx.close()
    await rm(temp, { recursive: true, force: true })
  }
}

await inlineImport()
