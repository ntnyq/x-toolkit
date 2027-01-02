import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import type { BrowserContext } from 'playwright-core'

export function readCircleMemory(profile: string) {
  const lines = execFileSync('ps', ['-axo', 'pid=,rss=,command='], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  }).split('\n')
  const renderers: Record<string, number> = {}
  let total = 0

  for (const line of lines) {
    if (!line.includes(profile)) {
      continue
    }

    const [, pid, rss] = line.match(/^\s*(\d+)\s+(\d+)/)!
    const size = Number(rss) / 1024

    total += size

    if (line.includes('--type=renderer')) {
      renderers[pid!] = size
    }
  }

  assert.ok(total > 0)

  return {
    rssMiB: Math.round(total),
    renderers,
  }
}

type Allocation = {
  attrs: Partial<Record<'size' | 'allocated_objects_size', { value: string }>>
}
type MemoryEvent = {
  pid: number
  id: string
  ts: number
  args?: {
    dumps?: {
      level_of_detail?: string
      allocators?: Record<string, Allocation>
    }
  }
}

export async function traceCircleMemory(context: BrowserContext) {
  const session = await context.newCDPSession(context.pages()[0]!)
  const stages: string[] = []
  const samples: {
    pid: number
    measurements: Record<string, number>
    id: string
    time: number
  }[] = []

  session.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value as unknown as MemoryEvent[]) {
      const allocations: Record<string, Allocation> | undefined =
        event.args?.dumps?.allocators

      if (
        event.args?.dumps?.level_of_detail !== 'detailed'
        || !allocations?.['v8/workers']
      ) {
        continue
      }

      const measurements: Record<string, number> = {}

      for (const key of [
        'v8/main',
        'v8/workers',
        'v8/workers/heap/new_space',
        'malloc',
        'malloc/allocated_objects',
        'partition_alloc',
        'blink_gc',
        'cc/tile_memory',
      ]) {
        measurements[key] =
          Number.parseInt(allocations[key]?.attrs.size?.value ?? '0', 16)
          / 1048576
      }

      let live = 0

      for (const [key, allocation] of Object.entries(allocations)) {
        if (key.startsWith('v8/workers/heap/') && key.includes('/isolate_')) {
          live += Number.parseInt(
            allocation.attrs.allocated_objects_size?.value ?? '0',
            16,
          )
        }
      }

      measurements['workerLive'] = live / 1048576
      samples.push({
        pid: event.pid,
        id: event.id,
        time: event.ts,
        measurements,
      })
    }
  })
  await session.send('Tracing.start', {
    categories: '-*,disabled-by-default-memory-infra',
  })

  return {
    async sample(stage: string) {
      const { success } = await session.send('Tracing.requestMemoryDump', {
        levelOfDetail: 'detailed',
      })

      assert.ok(success)
      stages.push(stage)
    },
    async finish() {
      const done = new Promise<void>(resolve =>
        session.once('Tracing.tracingComplete', () => resolve()),
      )

      await session.send('Tracing.end')
      await done
      await session.detach()
      const ids = [
        ...new Set(
          samples.sort((a, b) => a.time - b.time).map(sample => sample.id),
        ),
      ]

      assert.equal(ids.length, stages.length)

      for (const [index, stage] of stages.entries()) {
        const id = ids[index]
        const processes = samples.filter(sample => sample.id === id)

        assert.ok(processes.length > 0, stage)
        console.info('nativeMiB', JSON.stringify({ stage, processes }))
      }
    },
  }
}

export async function launchIdleBrowser(profile: string, extension: string) {
  const child = spawn(
    chromium.executablePath(),
    [
      '--headless',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      '--js-flags=--expose-gc',
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const exited = once(child, 'close')

  async function stop() {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
    }

    await exited
  }

  try {
    await once(child, 'spawn')

    for (let attempt = 0; attempt < 100; attempt++) {
      const port = await readFile(
        join(profile, 'DevToolsActivePort'),
        'utf8',
      ).catch(() => '')

      if (port) {
        const browser = await chromium.connectOverCDP(
          `http://127.0.0.1:${Number(port.split('\n')[0])}`,
        )
        const context = browser.contexts()[0]!

        return {
          context,
          stop,
          async disconnect() {
            assert.ok(
              context
                .pages()
                .every(page => !page.url().startsWith('chrome-extension://')),
            )
            await browser.close()

            for (let elapsed = 5; elapsed <= 45; elapsed += 5) {
              await delay(5000)
              console.info(
                'memory',
                JSON.stringify({
                  stage: `detached${elapsed}`,
                  ...readCircleMemory(profile),
                }),
              )
            }
          },
        }
      }

      await delay(100)
    }

    throw new Error('Temporary Chromium did not start')
  } catch (error) {
    await stop()

    throw error
  }
}
