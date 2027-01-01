import { Buffer } from 'node:buffer'
import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { MAX_BACKUP_BYTES } from '~/features/backup/utils/config'
import {
  ConnectionSchema,
  connectProvider,
  getBinding,
  syncPermissions,
} from '~/features/backup/utils/connection'
import { connectWebdav } from '~/features/backup/utils/webdav'

const credentials = {
  kind: 'webdav',
  address: 'https://DAV.example.org:9443/my folder',
  username: '同步',
  password: ' p:密 ',
} as const

test.each([
  'http://example.org/',
  'https:///example.org',
  'https://user:pass@example.org/',
  'https://*.example.org/',
  'https://example.org/x?token=x',
  'https://example.org/#fragment',
  'https://example.org\\other',
])('never request credentials for malformed collection %s', async address => {
  const fetch = vi.fn()

  vi.stubGlobal('fetch', fetch)
  await expect(connectWebdav({ ...credentials, address })).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

test('restrict access to a normalized host and isolate bindings by collection and account', async () => {
  const connection = v.parse(ConnectionSchema, credentials)

  expect(syncPermissions(connection).origins).toEqual([
    'https://dav.example.org/*',
  ])
  const key = await getBinding(connection)

  expect(key).toMatch(/^backup\.webdav\.[a-f0-9]{64}$/)
  expect((await connectProvider(connection)).identity).toBe(key)

  for (const change of [
    { username: 'other' },
    { address: 'https://dav.example.org/other' },
  ]) {
    expect(
      await getBinding(
        v.parse(ConnectionSchema, { ...credentials, ...change }),
      ),
    ).not.toBe(key)
  }

  expect(
    await getBinding(
      v.parse(ConnectionSchema, {
        ...credentials,
        address: `${credentials.address}/`,
        password: 'rotated',
      }),
    ),
  ).toBe(key)
  await expect(
    connectWebdav({ ...credentials, username: 'a:b' }),
  ).rejects.toThrow()
})

test('use UTF-8 Basic auth, conditional create and strong ETags with verified writes', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(new Response('one', { headers: { ETag: '"a"' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response('two', { headers: { ETag: '"b"' } }))

  vi.stubGlobal('fetch', request)
  const provider = await connectWebdav(credentials)

  expect(await provider.read()).toBeUndefined()
  await provider.write('one')
  await provider.write('two', '"a"')
  expect(request.mock.calls.map(([, init]) => init.method)).toEqual([
    'GET',
    'PUT',
    'GET',
    'PUT',
    'GET',
  ])

  for (const [url, options] of request.mock.calls) {
    expect(url).toBe(
      'https://dav.example.org:9443/my%20folder/x-toolkit.config.json',
    )
    expect(options).toMatchObject({
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(options.headers.get('Authorization')).toBe(
      `Basic ${Buffer.from('同步: p:密 ').toString('base64')}`,
    )
  }

  expect(request.mock.calls[1]![1].headers.get('if-none-match')).toBe('*')
  expect(request.mock.calls[3]![1].headers.get('if-match')).toBe('"a"')
})

test.each(['', '*', 'W/"version"', '"a", "b"', 'invalid'])(
  'reject unusable entity tag %s without writing',
  async tag => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response('file', { headers: { ETag: tag } }))

    vi.stubGlobal('fetch', request)
    const provider = await connectWebdav(credentials)

    await expect(provider.read()).rejects.toThrow()
    await expect(provider.write('file', tag)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  },
)

test('reject oversized bodies, rejected authentication and missing or inconsistent readbacks', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('x'.repeat(MAX_BACKUP_BYTES + 1), {
        headers: { ETag: '"v"' },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      new Response('other', { headers: { ETag: '"new"' } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response('same', { headers: { ETag: '"v"' } }))

  vi.stubGlobal('fetch', request)
  const provider = await connectWebdav(credentials)

  await expect(provider.read()).rejects.toThrow()
  await expect(
    provider.write('x'.repeat(MAX_BACKUP_BYTES + 1)),
  ).rejects.toThrow('size')
  await expect(provider.read()).rejects.toThrow('webdav')
  await expect(provider.write('file', '"v"')).rejects.toThrow('stale')
  await expect(provider.write('same', '"v"')).rejects.toThrow('etag')
})
