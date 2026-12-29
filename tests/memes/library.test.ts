import { expect, test } from 'vitest'
import { detectImage, importImage } from '../../features/memes/utils/images'
import {
  buildTerms,
  deleteMeme,
  editGroup,
  insertMeme,
  readImage,
  readLibrary,
  searchMemes,
  updateMeme,
} from '../../features/memes/utils/library'
import 'fake-indexeddb/auto'

function sample(hash: string, name = '你说得对') {
  return {
    item: {
      hash,
      name,
      terms: buildTerms(name, []),
      width: 2,
      height: 2,
      bytes: 3,
      tags: [],
      pinned: false,
      groups: [],
      created: 10,
    },
    original: new Blob(['hi']),
    thumbnail: new Blob(['a']),
  }
}

test('serializes duplicate imports and keeps the edited metadata after reopening', async () => {
  const image = sample('one')

  expect(
    (await Promise.all([insertMeme(image), insertMeme(image)])).sort(),
  ).toEqual([false, true])
  await updateMeme('one', { name: '吃瓜', tags: ['无语'], pinned: true })
  expect(await insertMeme(image)).toBe(false)
  const { items } = await readLibrary()

  expect(searchMemes(items, 'wy')).toMatchObject([
    { name: '吃瓜', pinned: true },
  ])
  expect(searchMemes(items, 'nsdd')).toHaveLength(0)
  expect(await (await readImage('one', 'originals'))?.text()).toBe('hi')
  await deleteMeme('one')
  expect(await readImage('one', 'originals')).toBeUndefined()
  expect(await readImage('one', 'thumbnails')).toBeUndefined()
  await expect(updateMeme('one', { pinned: true })).rejects.toThrow()
})

test('rolls back the original and metadata when preview storage fails', async () => {
  const image = sample('rollback')

  Object.assign(image, { thumbnail: () => {} })
  await expect(insertMeme(image)).rejects.toThrow()
  expect((await readLibrary()).items).toHaveLength(0)
  expect(await readImage('rollback', 'originals')).toBeUndefined()
})

test('reorders groups and removing one membership retains other groups and the image', async () => {
  await insertMeme(sample('two'))
  await editGroup('first', 'add')
  await editGroup('last', 'add')
  await editGroup('last', 'up')
  expect((await readLibrary()).groups).toEqual(['last', 'first'])
  await updateMeme('two', { groups: ['first', 'last'] })
  await editGroup('last', 'remove')
  expect((await readLibrary()).items).toMatchObject([{ groups: ['first'] }])
  await editGroup('first', 'remove')
  expect((await readLibrary()).items).toMatchObject([{ groups: [] }])
  await deleteMeme('two')
})

test('ranks exact matches above pinned substrings and indexes pinyin, initials and tags', () => {
  const exact = sample('a').item
  const pinned = { ...sample('b', '你说得对啊').item, pinned: true }

  for (const query of ['你说得对', 'N S D D', 'ｎｓｄｄ', 'nishuodedui']) {
    expect(searchMemes([pinned, exact], query)).toEqual([exact, pinned])
  }

  expect(searchMemes([exact, pinned], '')).toEqual([pinned, exact])
})

test('rejects unsupported, animated and oversized images before decoding', async () => {
  expect(await importImage(new File(['text'], 'renamed.png'))).toBe('invalid')
  expect(
    await importImage(new File([new Uint8Array(10485761)], 'large.jpg')),
  ).toBe('limit')
  const png = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 97, 99, 84, 76, 0, 0, 0, 0, 0,
    0, 0, 0, 73, 68, 65, 84, 0, 0, 0, 0,
  ])

  expect(detectImage(png.buffer)).toBeUndefined()
  const webp = new TextEncoder().encode('RIFF0000WEBPANIM\0\0\0\0VP8L\0\0\0\0')

  expect(detectImage(webp.buffer)).toBeUndefined()
})

test('ranks pins and confirmed attachments, preserves aliases and ignores deleted entries', async () => {
  const { markMemeUsed } = await import('../../features/memes/utils/library')
  const hashes = new Set(['recent-image', 'pinned-image', 'other-image'])

  for (const hash of hashes) {
    await insertMeme(sample(hash, hash))
  }

  await updateMeme('pinned-image', { pinned: true })
  await updateMeme('recent-image', { aliases: ['吃瓜'] })
  await Promise.all([
    markMemeUsed('recent-image'),
    markMemeUsed('recent-image'),
  ])
  const items = (await readLibrary()).items.filter(item =>
    hashes.has(item.hash),
  )

  expect(searchMemes(items, '').map(item => item.hash)).toEqual([
    'pinned-image',
    'recent-image',
    'other-image',
  ])
  expect(searchMemes(items, 'chigua')[0]).toMatchObject({
    hash: 'recent-image',
    uses: 2,
  })

  for (const hash of hashes) {
    await deleteMeme(hash)
  }

  await markMemeUsed('recent-image')
  expect((await readLibrary()).items.some(item => hashes.has(item.hash))).toBe(
    false,
  )
})
