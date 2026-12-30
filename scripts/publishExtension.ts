import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import process from 'node:process'

/**
 * List generated files using ZIP paths regardless of the host platform.
 * @param directory - Extension output root.
 * @returns Paths relative to the extension manifest.
 */
function listFiles(directory: string) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry =>
      relative(directory, join(entry.parentPath, entry.name))
        .split(sep)
        .join('/'),
    )
}

/**
 * WXT clears its output before compilation. Keep that operation off the live
 * extension path and on the same filesystem for atomic file replacement.
 * @param destination - Directory loaded as an unpacked extension.
 * @returns A private build directory and its publication step.
 */
export function stageExtension(destination: string) {
  mkdirSync(dirname(destination), { recursive: true })
  const directory = mkdtempSync(`${destination}-build-`)
  const cleanup = () => rmSync(directory, { recursive: true, force: true })

  process.once('exit', cleanup)

  return {
    /**
     * Disposable directory WXT can clear before bundling.
     */
    directory,
    /**
     * Publish complete build output and retire obsolete generated files.
     * @returns Previous hashed files to exclude from release archives.
     */
    publish() {
      const files = new Set(listFiles(directory))

      if (!files.has('manifest.json') || !files.has('options.html')) {
        cleanup()
        process.off('exit', cleanup)

        throw new Error('Incomplete extension build')
      }

      // Serialize publishers even when two independent builds finish together.
      const lock = `${destination}.lock`

      mkdirSync(lock)

      try {
        mkdirSync(destination, { recursive: true })
        const inventory = `${destination}.files`
        const existing = listFiles(destination)
        const previous = new Set(
          existsSync(inventory)
            ? readFileSync(inventory, 'utf8').split('\n')
            : existing,
        )
        const retained: string[] = []
        // An identical rebuild must not age out the last distinct generation.
        const unchanged =
          previous.size === files.size
          && [...previous].every(file => files.has(file))

        // Readers of either HTML generation must find all of its dependencies.
        const entries = [...files].filter(file => file.endsWith('.html'))
        const resources = [...files].filter(
          file => !file.endsWith('.html') && file !== 'manifest.json',
        )

        for (const file of [...resources, ...entries, 'manifest.json']) {
          const target = join(destination, file)

          mkdirSync(dirname(target), { recursive: true })
          renameSync(join(directory, file), target)
        }

        for (const file of existing) {
          if (files.has(file)) {
            continue
          }

          // Preserve one generation of lazy imports for already open tabs.
          if (
            (unchanged || previous.has(file))
            && /^(?:chunks|assets)\/[^/]+-[\w-]{8}\.\w+$/.test(file)
          ) {
            retained.push(file)
          } else {
            rmSync(join(destination, file))
          }
        }

        const next = join(directory, 'files')

        writeFileSync(next, [...files].join('\n'))
        renameSync(next, inventory)

        return retained
      } finally {
        rmSync(lock, { recursive: true, force: true })
        cleanup()
        process.off('exit', cleanup)
      }
    },
  }
}
