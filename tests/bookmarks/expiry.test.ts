import { expect, test, vi } from 'vitest'
import { SOURCE_EXPIRY_ALARM } from '~/features/bookmarks/constants'
import { scheduleSourceExpiry } from '~/features/bookmarks/utils/expiry'
import { openLibrary } from '~/features/bookmarks/utils/repository'
import 'fake-indexeddb/auto'

const alarms = vi.hoisted(() => ({
  create: vi.fn(),
  clear: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { alarms },
}))

test('the next expiry follows the earliest live source across accounts and survives refresh', async () => {
  const db = await openLibrary()
  const now = vi.spyOn(Date, 'now').mockReturnValue(100)

  await db.put('sources', { media: [], expires: 200 }, ['1', '1'])
  await db.put('sources', { media: [], expires: 300 }, ['2', '2'])
  await scheduleSourceExpiry()
  expect(alarms.create).toHaveBeenCalledWith(SOURCE_EXPIRY_ALARM, { when: 200 })
  await db.put('sources', { media: [], expires: 400 }, ['1', '1'])
  now.mockReturnValue(200)
  await scheduleSourceExpiry()
  expect(alarms.create).toHaveBeenLastCalledWith(SOURCE_EXPIRY_ALARM, {
    when: 300,
  })
  now.mockReturnValue(300)
  await scheduleSourceExpiry()
  expect(await db.count('sources')).toBe(1)
  expect(alarms.create).toHaveBeenLastCalledWith(SOURCE_EXPIRY_ALARM, {
    when: 400,
  })
  now.mockReturnValue(500)
  await scheduleSourceExpiry()
  expect(await db.count('sources')).toBe(0)
  expect(alarms.clear).toHaveBeenCalledWith(SOURCE_EXPIRY_ALARM)
})
