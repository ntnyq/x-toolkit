import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { stageExtension } from '../../scripts/publishExtension'

const root = mkdtempSync(join(tmpdir(), 'xtk-publish-'))
const destination = join(root, 'chrome-mv3')

afterEach(() => rmSync(root, { recursive: true, force: true }))

function prepare(version: string) {
  const staging = stageExtension(destination)

  mkdirSync(join(staging.directory, 'chunks'))
  writeFileSync(join(staging.directory, 'manifest.json'), '{}')
  writeFileSync(join(staging.directory, 'options.html'), version)
  writeFileSync(
    join(staging.directory, 'chunks', `MemeSettings-${version}.js`),
    version,
  )

  return staging
}

test('a failed build leaves live settings and manifest available', () => {
  prepare('aaaaaaaa').publish()
  const staged = stageExtension(destination)

  writeFileSync(join(staged.directory, 'options.html'), 'partial')
  expect(() => staged.publish()).toThrow('Incomplete')
  expect(readFileSync(join(destination, 'options.html'), 'utf8')).toBe(
    'aaaaaaaa',
  )
  expect(existsSync(join(destination, 'manifest.json'))).toBe(true)
})

test('open tabs retain the previous lazy chunk without including it in release ZIPs', () => {
  const old = 'chunks/MemeSettings-aaaaaaaa.js'

  expect(prepare('aaaaaaaa').publish()).toEqual([])
  const next = prepare('bbbbbbbb')

  expect(readFileSync(join(destination, 'options.html'), 'utf8')).toBe(
    'aaaaaaaa',
  )
  expect(next.publish()).toEqual([old])
  expect(readFileSync(join(destination, 'options.html'), 'utf8')).toBe(
    'bbbbbbbb',
  )
  expect(prepare('bbbbbbbb').publish()).toEqual([old])
  expect(existsSync(join(destination, old))).toBe(true)
  expect(prepare('cccccccc').publish()).toEqual([
    'chunks/MemeSettings-bbbbbbbb.js',
  ])
  expect(existsSync(join(destination, old))).toBe(false)
})
