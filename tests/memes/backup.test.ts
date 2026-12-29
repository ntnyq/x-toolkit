import {
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
} from '@zip.js/zip.js/lib/zip-core-native.js'
import { afterEach, expect, test, vi } from 'vitest'
import { exportBackup, previewBackup } from '../../features/memes/utils/backup'
import { storeImage } from '../../features/memes/utils/images'
import {
  deleteMeme,
  editGroup,
  markMemeUsed,
  mergeLibrary,
  readImage,
  readLibrary,
  updateMeme,
} from '../../features/memes/utils/library'
import 'fake-indexeddb/auto'

const file = new File(
  [new Uint8Array([255, 216, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9])],
  'source.jpg',
)

async function seed() {
  vi.stubGlobal('createImageBitmap', async () => ({
    width: 12,
    height: 10,
    close() {},
  }))
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {
          drawImage() {},
        }
      }
      async convertToBlob() {
        return new Blob(['thumb'])
      }
    },
  )
  const result = await storeImage(file, '123')

  if (!result.hash) {
    throw new Error('seed')
  }

  await editGroup('a', 'add')
  await editGroup('b', 'add')
  await editGroup('empty', 'add')
  await updateMeme(result.hash, {
    tags: ['tag'],
    aliases: ['别名'],
    groups: ['a', 'b'],
    pinned: true,
  })
  await markMemeUsed(result.hash)

  return result.hash
}

afterEach(async () => {
  const data = await readLibrary()

  for (const item of data.items) {
    await deleteMeme(item.hash)
  }

  for (const group of data.groups) {
    await editGroup(group, 'remove')
  }

  vi.unstubAllGlobals()
})

async function pack(manifest: unknown, path?: string, blob: Blob = file) {
  const writer = new ZipWriter(new BlobWriter(), {
    level: 0,
    useWebWorkers: false,
  })

  await writer.add(
    'manifest.json',
    new BlobReader(new Blob([JSON.stringify(manifest)])),
  )

  if (path) {
    await writer.add(path, new BlobReader(blob))
  }

  return writer.close()
}

test('preserves ordered empty groups and originals, excludes provenance, rebuilds aliases and keeps previews read-only', async () => {
  const hash = await seed()
  const zip = await exportBackup()
  const reader = new ZipReader(new BlobReader(zip), { useWebWorkers: false })
  const entries = await reader.getEntries()

  expect(entries.map(e => e.filename)).toEqual([
    'manifest.json',
    `images/${hash}`,
  ])
  const meta = entries[0]!

  if (meta.directory) {
    throw new Error('metadata')
  }

  expect(
    JSON.parse(await (await meta.getData(new BlobWriter())).text()).items[0],
  ).toEqual({
    name: 'source',
    hash,
    pinned: true,
    tags: ['tag'],
    aliases: ['别名'],
    groups: ['a', 'b'],
    created: expect.any(Number),
  })
  await reader.close()
  await deleteMeme(hash)

  for (const group of ['a', 'b', 'empty']) {
    await editGroup(group, 'remove')
  }

  const preview = await previewBackup(zip)

  expect(await readLibrary()).toEqual({ items: [], groups: [] })
  expect(preview.damaged).toEqual([])
  expect(await mergeLibrary(preview.groups, preview.images)).toEqual({
    added: 1,
    merged: 0,
  })
  expect((await readLibrary()).groups).toEqual(['a', 'b', 'empty'])
  expect((await readLibrary()).items[0]?.terms).toContain('bieming')
  expect(await (await readImage(hash, 'originals'))?.arrayBuffer()).toEqual(
    await file.arrayBuffer(),
  )
  expect(await (await readImage(hash, 'thumbnails'))?.text()).toBe('thumb')
})
test('limits a group export and merges duplicates without overwriting edits after preview', async () => {
  const hash = await seed()
  const backup = await exportBackup('a')
  const data = await previewBackup(backup)

  expect(data.groups).toEqual(['a'])
  expect(data.images[0]?.item.groups).toEqual(['a'])
  expect(data.conflicts).toEqual(['source → source'])
  await updateMeme(hash, {
    name: 'local',
    tags: ['new'],
    aliases: ['here'],
    groups: ['b'],
    pinned: false,
  })

  for (let i = 0; i < 2; i++) {
    expect(await mergeLibrary(data.groups, data.images)).toEqual({
      added: 0,
      merged: 1,
    })
  }

  expect((await readLibrary()).items).toMatchObject([
    {
      name: 'local',
      tags: ['new', 'tag'],
      groups: ['b', 'a'],
      aliases: ['here', '别名'],
      pinned: false,
      postId: '123',
      uses: 1,
    },
  ])
  expect((await previewBackup(await exportBackup(''))).images).toHaveLength(0)
})
test('rejects unsafe structure, unexpected paths, unsupported versions and duplicate digests', async () => {
  const hash = await seed()
  const manifest = { version: 1, items: [], groups: [] }
  const item = {
    hash,
    name: 'test',
    aliases: [],
    groups: [],
    created: 1,
    pinned: false,
    tags: [],
  }

  for (const zip of [
    await pack({ ...manifest, version: 2 }),
    await pack(manifest, '../x'),
    await pack(manifest, `images/${hash}`),
    await pack({ ...manifest, items: [item, item] }),
    await pack({ ...manifest, items: [{ ...item, groups: ['missing'] }] }),
    new Blob(['bad']),
  ]) {
    await expect(previewBackup(zip)).rejects.toThrow()
  }
})
test('reports missing, invalid and mismatched bytes while refusing oversized entries', async () => {
  await seed()
  const hash = '0'.repeat(64)
  const manifest = {
    version: 1,
    items: [
      {
        hash,
        name: 'broken',
        created: 1,
        aliases: [],
        groups: [],
        tags: [],
        pinned: false,
      },
    ],
    groups: [],
  }
  const path = `images/${hash}`

  for (const zip of [
    await pack(manifest),
    await pack(manifest, path),
    await pack(manifest, path, new Blob(['x'])),
  ]) {
    expect(await previewBackup(zip)).toMatchObject({
      damaged: ['broken'],
      images: [],
    })
  }

  await expect(
    previewBackup(
      await pack(
        manifest,
        path,
        new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]),
      ),
    ),
  ).rejects.toThrow('limit')
})
test('rolls back directory, assets and duplicate edits on a late storage failure', async () => {
  const hash = await seed()
  const { images } = await previewBackup(await exportBackup())
  const first = images[0]!

  await updateMeme(hash, { tags: ['original'] })
  const before = await readLibrary()
  const bad = { ...first, item: { ...first.item, hash: 'other' } }

  Object.assign(bad, { thumbnail: () => {} })
  await expect(mergeLibrary(['new'], [first, bad])).rejects.toThrow()
  expect(await readLibrary()).toEqual(before)
  expect(await readImage('other', 'originals')).toBeUndefined()
})

test('leaves the library unchanged when storage quota is exhausted', async () => {
  const hash = await seed()
  const { images } = await previewBackup(await exportBackup())

  await deleteMeme(hash)
  const before = await readLibrary()
  const add = vi
    .spyOn(IDBObjectStore.prototype, 'add')
    .mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })

  try {
    await expect(mergeLibrary(['quota'], images)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    })
  } finally {
    add.mockRestore()
  }

  expect(await readLibrary()).toEqual(before)
  expect(await readImage(hash, 'originals')).toBeUndefined()
})
