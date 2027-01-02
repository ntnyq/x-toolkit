import { readFile } from 'node:fs/promises'
import { loadavg } from 'node:os'
import process from 'node:process'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

/**
 * Repeat each case after a separate warm-up and two garbage collections.
 */
const SAMPLE_COUNT = 20
/**
 * Use 1,080 consecutive queries per case for the extended P99 comparison.
 */
const RANGE_SAMPLE_COUNT = process.argv.includes('tail') ? 1080 : 120

/**
 * Sorted nearest-rank percentile.
 * @param values - Independent browser samples.
 * @param fraction - Requested quantile in (0, 1].
 * @returns Measured value rounded for display.
 */
function percentile(values: number[], fraction: number) {
  const sorted = values.toSorted((a, b) => a - b)

  return Number(sorted[Math.ceil(fraction * values.length) - 1]!.toFixed(3))
}

/**
 * Bundle production storage code into an isolated origin with no access to extension data.
 */
async function benchmarkCircle() {
  const eventBatch = Number(
    process.argv.find(arg => arg.startsWith('eventBatch='))?.slice(11) ?? 512,
  )

  if (![256, 384, 512, 768].includes(eventBatch)) {
    throw new RangeError('Unsupported event batch size')
  }

  const bundle = await build({
    // Vary the event cap in the isolated benchmark bundle only.
    plugins: process.argv.includes('eventsOnly')
      ? [
          {
            name: 'migration-event-batch',
            setup(context) {
              context.onLoad(
                { filter: /\/migrateLegacy\.ts$/ },
                async ({ path }) => {
                  const source = await readFile(path, 'utf8')
                  const declaration = 'const MIGRATION_BATCH_SIZE = 512'

                  if (!source.includes(declaration)) {
                    throw new Error('Migration batch constant changed')
                  }

                  return {
                    loader: 'ts',
                    contents: source.replace(
                      declaration,
                      () => `const MIGRATION_BATCH_SIZE = ${eventBatch}`,
                    ),
                  }
                },
              )
            },
          },
        ]
      : [],
    entryPoints: ['tests/manual/circleBenchmark.ts'],
    bundle: true,
    write: false,
    globalName: 'circleBenchmark',
    define: { 'import.meta.env': '{}' },
    alias: { '~': process.cwd() },
  })
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--enable-precise-memory-info'],
  })

  try {
    const page = await browser.newPage()

    await page.route('**/*', route =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    )
    await page.goto('https://benchmark.invalid/')
    const baselineRoot = process.argv
      .find(arg => arg.startsWith('baseline='))
      ?.slice(9)

    console.info('environment', {
      chromium: browser.version(),
      load: loadavg(),
    })

    if (baselineRoot) {
      // Both fixture modules must see the same epoch for exact half-open bounds.
      const control = await build({
        entryPoints: ['tests/manual/circleBenchmark.ts'],
        bundle: true,
        write: false,
        globalName: 'circleControl',
        define: { 'import.meta.env': '{}' },
        alias: { '~': baselineRoot },
      })

      await page.addScriptTag({
        content: `const clock=Date.now;const epoch=clock();Date.now=()=>epoch;
      ${control.outputFiles[0]!.text}
      ${bundle.outputFiles[0]!.text}
      Date.now=clock;`,
      })
    } else {
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text })
    }

    const cdp = await page.context().newCDPSession(page)

    // A second sweep also releases objects retained by completed asynchronous operations.
    async function retained() {
      await cdp.send('HeapProfiler.collectGarbage')
      await cdp.send('HeapProfiler.collectGarbage')

      return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576
    }

    const dense = process.argv.some(arg => arg.startsWith('denseProfiles'))

    if (process.argv.includes('reentry')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

      for (const size of [
        13108, 13109, 20000, 26215, 26216, 40000, 60000, 65535, 65536,
      ]) {
        const samples: number[] = []
        let bytes: Record<string, number> = {}

        for (let i = 0; i < 26; i++) {
          const { elapsed, ...memory } = await page.evaluate<{
            elapsed: number
            initial: number
            released: number
            restored: number
          }>(`circleBenchmark.measureReentry(${size})`)

          bytes = memory

          if (i) {
            samples.push(elapsed)
          }
        }

        console.info(
          'reentry',
          JSON.stringify({ size, ...bytes, p95: percentile(samples, 0.95) }),
        )
      }

      return
    }

    if (process.argv.includes('profileReads')) {
      for (const stride of [1, 2, 50]) {
        for (const batchSize of [96, 128, 160, 192, 256]) {
          const samples = await page.evaluate<number[]>(
            `circleBenchmark.measureProfileReads(${stride},${batchSize})`,
          )

          console.info('profileReads', {
            stride,
            batchSize,
            p50: percentile(samples, 0.5),
            p95: percentile(samples, 0.95),
          })
        }
      }

      return
    }

    if (process.argv.includes('directories')) {
      for (const hitPercent of [10, 50, 100]) {
        for (const length of [64, 2048]) {
          await page.evaluate('circleBenchmark.resetRange()')
          const args = `${hitPercent},${length}`

          await page.evaluate(`circleBenchmark.seedDirectory(${args})`)
          const baseline = await retained()
          const backing = (await cdp.send('Runtime.getHeapUsage'))
            .backingStorageSize
          const samples = await page.evaluate<number[]>(
            `circleBenchmark.measureDirectory(${args})`,
          )
          const retainedMiB =
            (await retained())
            - baseline
            + ((await cdp.send('Runtime.getHeapUsage')).backingStorageSize
              - backing)
              / 1048576

          console.info('directory', {
            hitPercent,
            length,
            retainedMiB,
            p95: percentile(samples, 0.95),
          })
        }
      }

      return
    }

    if (process.argv.includes('ties')) {
      for (const percent of [0, 10, 50, 100]) {
        const mixed = process.argv.includes('mixed')
        const samples = await page.evaluate<number[]>(
          `circleBenchmark.measureTies(${percent},${mixed})`,
        )

        console.info('ties', {
          percent,
          mixed,
          p50: percentile(samples, 0.5),
          p95: percentile(samples, 0.95),
        })
      }

      return
    }

    if (process.argv.includes('matrix')) {
      // Include typed arrays in retained bytes. Use a different owner for every data distribution.
      const memory = async () =>
        (await retained())
        + (await cdp.send('Runtime.getHeapUsage')).backingStorageSize / 1048576
      let owner = 900000

      for (const [count, distinct, long] of [
        [40000, 500, true],
        [40000, 10000, true],
        [40000, 20000, true],
        [40000, 40000, false],
        [40000, 40000, true],
        [52429, 52429, true],
        [52430, 52430, true],
        [60000, 60000, true],
        [65535, 65535, true],
        [65536, 65536, true],
      ] as const) {
        const args = `"${++owner}",${count},${distinct}`

        await page.evaluate(`circleBenchmark.seedWindow(${args},${long})`)
        const run = (i: number) =>
          page.evaluate<number>(`circleBenchmark.measureWindow(${args},${i})`)

        await run(0)
        await page.evaluate('circleBenchmark.resetRange()')
        const baseline = await memory()
        const cold = await run(0)

        await run(1)
        const retainedMiB = (await memory()) - baseline
        const samples: number[] = []

        for (let i = 0; i < 120; i++) {
          samples.push(await run(i % 3))
        }

        // Grow above the 65536-bucket threshold in 37-event steps so index
        // eviction and repeated rebuilds appear separately from contained reads.
        if (count === 60000) {
          await page.evaluate('circleBenchmark.resetRange()')
          const extensions: number[] = []

          await run(37 * 120)
          await run(37 * 121)
          const reentryMs = await run(37 * 119)

          for (let i = 118; i >= 0; i--) {
            extensions.push(await run(37 * i))
          }

          console.info(
            'extension',
            JSON.stringify({
              count,
              reentryMs,
              medianMs: percentile(extensions, 0.5),
              p95Ms: percentile(extensions, 0.95),
            }),
          )
        }

        console.info(
          'matrix',
          JSON.stringify({
            count,
            distinct,
            long,
            cold,
            retainedMiB,
            medianMs: percentile(samples, 0.5),
            p95Ms: percentile(samples, 0.95),
          }),
        )
        await page.evaluate('circleBenchmark.resetRange()')
      }

      return
    }

    if (process.argv.includes('migration')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const conflicts = Number(
        process.argv.find(arg => arg.startsWith('conflicts='))?.split('=')[1]
          ?? 0,
      )

      if (![0, 10, 50, 100].includes(conflicts)) {
        throw new RangeError('Expected conflicts=0, 10, 50 or 100')
      }

      const mode = process.argv.includes('eventsOnly')
        ? 'events'
        : process.argv.includes('profilesOnly')
          ? 'profiles'
          : 'full'

      console.info('conflictPercent', conflicts, mode, { eventBatch })
      const { elapsedMs, batches, phases, peakMiB } = await page.evaluate<{
        elapsedMs: number
        peakMiB: number
        phases: Record<string, number[]>
        batches: number[]
      }>(`circleBenchmark.measureMigration(${conflicts},"${mode}")`)

      console.info('migrationMs', elapsedMs)

      if (mode !== 'full') {
        console.info('peakMiB', peakMiB)
      }

      for (const [phase, times] of Object.entries(phases)) {
        if (times.length) {
          console.info(phase, {
            count: times.length,
            p50: percentile(times, 0.5),
            p95: percentile(times, 0.95),
          })
        }
      }

      if (!batches.length) {
        return
      }

      console.info(
        'profileBatchesMs',
        JSON.stringify({
          count: batches.length,
          total: batches.reduce((a, b) => a + b, 0),
          p95: percentile(batches, 0.95),
          max: Math.max(...batches),
          samples: batches,
        }),
      )

      return
    }

    console.table(await page.evaluate(`circleBenchmark.initialize(${dense})`))

    if (baselineRoot) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const series = ['circleControl', 'circleBenchmark']
      const rows = series.map(() =>
        Array.from({ length: 5 }, () => [] as number[]),
      )
      const cycles = process.argv.includes('tail') ? 500 : 100

      // Alternate first position within every pair on the same database.
      for (let i = -4; i < cycles * 2; i++) {
        for (const index of [i & 1, 1 - (i & 1)]) {
          const api = series[index]!
          const data = rows[index]!
          const times = await page.evaluate<number[]>(`(async()=>{
            const api=${api}
            const times=[]
            api.resetRange()
            if(${i}<${cycles}){
              for(let j=0;j<3;j++) times.push(await api.measureRange('moving1000',j,${dense}))
              times.push(times[0]+times[1]+times[2])
              api.resetRange()
            }
            times[4]=(await api.measureOverlap(${dense})).elapsed
            return times
          })()`)

          if (i >= 0) {
            times.forEach((ms, j) => {
              if (typeof ms === 'number') {
                data[j]!.push(ms)
              }
            })
          }
        }
      }

      for (const [i, row] of rows.entries()) {
        for (const [j, times] of row.entries()) {
          console.info(
            series[i],
            ['cold', 'second', 'third', 'sum', 'overlap'][j],
            times.length,
            ...[0.5, 0.95, 0.99].map(p => percentile(times, p)),
          )
        }
      }

      return
    }

    if (process.argv.includes('threshold')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const groups = [63, 64].map(() =>
        Array.from({ length: 4 }, () => [] as number[]),
      )

      for (let i = 0; i < 100; i++) {
        const first = Number(Math.random() < 0.5)

        for (const index of [first, 1 - first]) {
          const times = await page.evaluate<number[]>(
            `circleBenchmark.measureThreshold(${63 + index})`,
          )

          times.forEach((time, j) => groups[index]![j]!.push(time))
        }
      }

      groups.forEach((group, index) =>
        console.info(
          'threshold',
          63 + index,
          group.map(samples => percentile(samples, 0.95)),
        ),
      )

      return
    }

    if (process.argv.includes('staggered')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const samples: number[] = []

      for (let i = 0; i < 100; i++) {
        samples.push(
          await page.evaluate<number>('circleBenchmark.measureStaggered()'),
        )
      }

      console.info('staggered', {
        p95: percentile(samples, 0.95),
        p99: percentile(samples, 0.99),
      })

      return
    }

    if (process.argv.includes('fanout')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

      for (const concurrency of [4, 16, 32, 64]) {
        const samples: number[] = []

        for (let i = 0; i < 25; i++) {
          await page.evaluate('circleBenchmark.resetRange()')
          const { elapsed } = await page.evaluate<{ elapsed: number }>(
            `circleBenchmark.measureOverlap(${dense},${concurrency})`,
          )

          samples.push(elapsed)
        }

        console.info('fanout', {
          concurrency,
          p50: percentile(samples, 0.5),
          p95: percentile(samples, 0.95),
        })
      }

      return
    }

    if (process.argv.includes('overflow')) {
      console.table(await page.evaluate('circleBenchmark.measureOverflow()'))
    }

    if (process.argv.includes('stages')) {
      // The first checkpoint lookup follows ranking selection. Report both stages
      // for slow requests separately to distinguish scan and hydration delays.
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const rows: {
        total: number
        scanAndSelect: number
        metadataAndProfiles: number
      }[] = []

      for (let i = 0; i < (process.argv.includes('tail') ? 500 : 100); i++) {
        rows.push(
          await page.evaluate(`circleBenchmark.measureColdStages(${dense})`),
        )
      }

      for (const group of [rows, rows.filter(row => row.total > 150)]) {
        if (!group.length) {
          continue
        }

        for (const field of [
          'total',
          'scanAndSelect',
          'metadataAndProfiles',
        ] as const) {
          const times = group.map(row => row[field])

          console.info(field, {
            count: times.length,
            p50: percentile(times, 0.5),
            p95: percentile(times, 0.95),
            p99: percentile(times, 0.99),
          })
        }
      }

      return
    }

    if (process.argv.includes('allocations')) {
      await page.evaluate('circleBenchmark.measure("denseProfiles",1)')
      await retained()
      await cdp.send('HeapProfiler.startSampling', {
        samplingInterval: 4096,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      })
      await page.evaluate('circleBenchmark.measure("denseProfiles",3)')
      const { profile } = await cdp.send('HeapProfiler.stopSampling')
      const totals = new Map<string, number>()

      function visit(node: typeof profile.head) {
        const name = node.callFrame.functionName

        totals.set(name, (totals.get(name) ?? 0) + node.selfSize)
        node.children?.forEach(visit)
      }

      visit(profile.head)
      console.table(
        Array.from(totals)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20),
      )

      return
    }

    if (process.argv.includes('cold')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const samples: number[][] = Array.from({ length: 9 }, () => [])
      // Measure residency outside the timed series. A forced collection
      // between two reads changes the latency of the following request.
      const warm = async () => {
        for (let i = 0; i < 2; i++) {
          await page.evaluate(
            `circleBenchmark.measureRange("moving1000",${i},${dense})`,
          )
        }
      }

      await warm()
      await page.evaluate('circleBenchmark.resetRange()')
      const baseline = await retained()
      const storage = (await cdp.send('Runtime.getHeapUsage'))
        .backingStorageSize

      await warm()
      console.info(
        'windowMiB',
        (await retained())
          - baseline
          + ((await cdp.send('Runtime.getHeapUsage')).backingStorageSize
            - storage)
            / 1048576,
      )

      const cycles = process.argv.includes('tail') ? 500 : 100

      // Collect ten observations in the upper percentile of the longer overlap run.
      const overlaps = process.argv.includes('tail') ? 1000 : cycles

      for (let i = 0; i < overlaps; i++) {
        if (i < cycles) {
          await page.evaluate('circleBenchmark.resetRange()')

          for (let j = 0; j < 3; j++) {
            samples[j]!.push(
              await page.evaluate<number>(
                `circleBenchmark.measureRange("moving1000",${j},${dense})`,
              ),
            )
          }

          // Sum observations from the same cycle before calculating percentiles.
          samples[3]!.push(samples[0]![i]! + samples[1]![i]! + samples[2]![i]!)
        }

        await page.evaluate('circleBenchmark.resetRange()')
        const { elapsed, completions } = await page.evaluate<{
          elapsed: number
          completions: number[]
        }>(`circleBenchmark.measureOverlap(${dense})`)

        samples[4]!.push(elapsed)

        for (const [j, time] of completions.entries()) {
          samples[5 + j]!.push(time)
        }
      }

      for (const [index, times] of samples.entries()) {
        console.info(
          [
            'cold',
            'second',
            'third',
            'sum',
            'overlap',
            'request1',
            'request2',
            'request3',
            'request4',
          ][index],
          ...[0.5, 0.95, 0.99].map(p => percentile(times, p)),
          {
            cycles: times.length,
            over150Ms: times.filter(time => time > 150).length,
            maxMs: Math.max(...times),
          },
        )
      }

      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    }

    if (
      process.argv.length === 2
      || process.argv.includes('ranges')
      || process.argv.includes('load')
      || (process.argv.includes('tail') && !process.argv.includes('cold'))
    ) {
      for (const mode of [
        'changing',
        'sliding',
        'incoming',
        'versioned',
        'moving',
        'moving1000',
        'overlap1000',
        'metadata',
      ]) {
        const load = process.argv.includes('load')

        if (
          load
          && !['moving', 'moving1000', 'overlap1000', 'metadata'].includes(mode)
        ) {
          continue
        }

        if (load) {
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        }

        await page.evaluate('circleBenchmark.resetRange()')
        const baseline = await retained()
        const storage = (await cdp.send('Runtime.getHeapUsage'))
          .backingStorageSize
        const run = (index: number) =>
          page.evaluate(
            `circleBenchmark.measureRange("${mode}",${index})`,
          ) as Promise<number>

        for (let i = 0; i < 5; i++) {
          await run(i)
        }

        await retained()
        const samples: number[] = []

        // Keep natural GC and scheduling pauses in the tail of a continuous series.
        for (let i = 0; i < RANGE_SAMPLE_COUNT; i++) {
          samples.push(await run(i + 5))
        }

        console.info(
          mode,
          JSON.stringify({
            count: samples.length,
            medianMs: percentile(samples, 0.5),
            p95Ms: percentile(samples, 0.95),
            p99Ms: percentile(samples, 0.99),
            maxMs: Math.max(...samples),
            over50Ms: samples.filter(ms => ms > 50).length,
            over100Ms: samples.filter(ms => ms > 100).length,
            cpuSlowdown: load ? 4 : 1,
            retainedMiB: (await retained()) - baseline,
            buffersMiB:
              ((await cdp.send('Runtime.getHeapUsage')).backingStorageSize
                - storage)
              / 1048576,
          }),
        )
      }
    }

    await page.evaluate('circleBenchmark.resetRange()')

    if (process.argv.includes('load')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    }

    for (const name of [
      ...[256, 512, 1024, 2048, 4096].flatMap(size => [
        `page${size}`,
        `cancel${size}`,
      ]),
      'accounts',
      'recovery',
      'interrupted',
      'expiry',
      'cancel',
      'empty',
      'default',
      'limits',
      'excluded',
      'sparseExclusions',
      'cachedExclusions',
      'directions',
      'rank500',
      'rank50000',
      'read',
      'profiles',
      ...(dense
        ? [
            'denseProfiles',
            ...[64, 96, 128, 160, 192, 256].map(size => `denseProfiles${size}`),
          ]
        : []),
      'parallel',
      'burst',
      'serial',
      'write',
      'writeRepeat',
    ]) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) {
        continue
      }

      await page.evaluate(`circleBenchmark.prepare("${name}")`)
      const measure = async () => {
        if (name === 'interrupted') {
          await page.evaluate('circleBenchmark.stageRecovery()')
        }

        return page.evaluate(
          `circleBenchmark.measure("${name}",${name === 'serial' ? 3 : 1})`,
        ) as Promise<{ elapsed: number; peak: number; combinedPeak: number }>
      }

      const writing = name.startsWith('write')
      const stage = () =>
        name === 'expiry'
          ? page.evaluate('circleBenchmark.stageExpiry()')
          : page.evaluate(`circleBenchmark.stageWrites("${name}")`)

      if (writing || name === 'expiry') {
        await stage()
      }

      await measure()

      if (writing) {
        await page.evaluate('circleBenchmark.verifyWrites()')
      }

      const times: number[] = []
      const peaks: number[] = []
      const combinedPeaks: number[] = []
      const buffers: number[] = []
      const deltas: number[] = []
      const bases: number[] = []

      for (let i = 0; i < SAMPLE_COUNT; i++) {
        if (writing || name === 'expiry') {
          await stage()
        }

        const baseline = await retained()

        const backing = (await cdp.send('Runtime.getHeapUsage'))
          .backingStorageSize

        bases.push(baseline)
        const sample = await measure()

        times.push(sample.elapsed)
        peaks.push(sample.peak)
        combinedPeaks.push(sample.combinedPeak)
        deltas.push((await retained()) - baseline)
        buffers.push(
          ((await cdp.send('Runtime.getHeapUsage')).backingStorageSize
            - backing)
            / 1048576,
        )

        if (writing) {
          await page.evaluate('circleBenchmark.verifyWrites()')
        }
      }

      console.info(
        name,
        JSON.stringify({
          medianMs: percentile(times, 0.5),
          p95Ms: percentile(times, 0.95),
          baselineMiB: percentile(bases, 0.5),
          medianPeakMiB: percentile(peaks, 0.5),
          // Include the synchronous handoff between ranking and profile reads.
          combinedPeakMiB: percentile(combinedPeaks, 0.5),
          retainedBuffersMiB: percentile(buffers, 0.5),
          maxPeakMiB: Math.max(...peaks).toFixed(3),
          retainedMiB: percentile(deltas, 0.5),
        }),
      )
    }

    if (process.argv.length === 2 || process.argv.includes('stress')) {
      await page.evaluate('circleBenchmark.prepare("read")')
      const before = await retained()
      const stress = await page.evaluate('circleBenchmark.measure("read",30)')

      console.info('stress', stress, {
        retainedMiB: (await retained()) - before,
      })
      await cdp.send('HeapProfiler.startSampling', {
        samplingInterval: 16384,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      })
      await page.evaluate('circleBenchmark.measure("read",1)')
      const { profile } = await cdp.send('HeapProfiler.stopSampling')

      console.info(
        'sampledAllocationMiB',
        profile.samples.reduce((sum, item) => sum + item.size, 0) / 1048576,
      )
      console.table(await page.evaluate('circleBenchmark.compareDailyGroups()'))
      const heap = await retained()

      console.info(
        'avatars',
        await page.evaluate('circleBenchmark.measureAvatars()'),
        { retainedMiB: (await retained()) - heap },
      )
    }
  } finally {
    await browser.close()
  }
}

await benchmarkCircle()
