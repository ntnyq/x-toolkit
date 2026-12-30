import { openDB } from 'idb'
import { expect, test } from 'vitest'
import { openLibrary } from '~/features/bookmarks/utils/repository'
import 'fake-indexeddb/auto'

test('upgrading a v1 library removes only the unused publication index', async () => {
  const old = await openDB('x-toolkit-bookmarks', 1, {
    upgrade(db) {
      const store = db.createObjectStore('search')

      store.createIndex('published', ['viewer', 'published', 'id'])
      store.createIndex('recent', ['viewer', 'recent', 'order', 'id'])
      store.createIndex('groups', 'memberships', { multiEntry: true })
    },
  })
  const row = {
    viewer: '22',
    id: '13',
    published: 100,
    order: 1,
    recent: -200,
    memberships: ['22/group'],
  }

  await old.put('search', row, ['22', '13'])
  old.close()
  const db = await openLibrary()

  expect(db.version).toBe(2)
  expect(Array.from(db.transaction('search').store.indexNames)).toEqual([
    'groups',
    'recent',
  ])
  expect(await db.getFromIndex('search', 'groups', '22/group')).toEqual(row)
  expect(
    await db.getFromIndex('search', 'recent', ['22', -200, 1, '13']),
  ).toEqual(row)
})
