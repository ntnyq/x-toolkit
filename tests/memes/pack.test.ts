import { readFile } from 'node:fs/promises'
import { afterEach, expect, test, vi } from 'vitest'
import approved from '../../assets/meme-packs/approved.json'
import { searchMemes } from '../../features/memes/utils/library'
import {
  installPack,
  readCatalog,
  readManifest,
  readPack,
  writePack,
} from '../../features/memes/utils/pack'
import 'fake-indexeddb/auto'

function mockBucket(broken = '') {
  vi.stubEnv('WXT_MEME_PACK_URL', 'https://cdn.example.org/meme-packs/')
  const request = vi.fn(async (url: URL, options: RequestInit) => {
    expect(url.origin).toBe('https://cdn.example.org')
    expect(url.search).toBe('')
    expect(options).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })

    if (url.pathname.endsWith(broken) && broken) {
      return new Response('123')
    }

    return new Response(new Uint8Array(await readFile(`public${url.pathname}`)))
  })

  vi.stubGlobal('fetch', request)

  return request
}

afterEach(async () => {
  await writePack()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
test('requests only catalog metadata on discovery and matches localized keywords after installation', async () => {
  const fetch = mockBucket()

  expect(await readCatalog()).toBe(2)
  expect(fetch).toHaveBeenCalledTimes(1)
  const pack = await installPack(2, 'developer')
  const items = pack.images.map(image => image.item)

  for (const query of ['huigun', '回滚', 'rollback', '롤백']) {
    expect(searchMemes(items, query)[0]?.hash).toBe(approved[1]!.hash)
  }

  await writePack()
  expect(await readPack()).toBeUndefined()
})
test('preserves the installed version on corrupt assets, modified manifests or unsupported versions', async () => {
  mockBucket()
  await installPack(1, 'developer')
  mockBucket(`${approved[2]!.preview}.png`)
  await expect(installPack(2, 'developer')).rejects.toThrow('digest')
  mockBucket('manifest.json')
  await expect(installPack(2, 'developer')).rejects.toThrow('manifest')
  await expect(readManifest(3)).rejects.toThrow('version')
  expect((await readPack())?.version).toBe(1)
})
test('rejects oversized streams, unapproved revisions and insecure endpoints', async () => {
  mockBucket()
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(262145)))
  await expect(readCatalog()).rejects.toThrow('limit')
  vi.stubGlobal('fetch', async () =>
    Response.json({ latest: 9, versions: [9] }),
  )
  await expect(readCatalog()).rejects.toThrow('catalog')
  vi.stubEnv('WXT_MEME_PACK_URL', 'http://example.org/')
  await expect(readCatalog()).rejects.toThrow('origin')
})
