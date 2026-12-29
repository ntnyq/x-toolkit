import { beforeEach, expect, test, vi } from 'vitest'
import { LOCAL_WINDOW_MS } from '~/features/visibility/constants/checks'
import { RECOVERY_PREFIX } from '~/features/visibility/constants/report'
import {
  removeRecovery,
  restoreRecoveryAlarms,
  updateRecovery,
} from '~/features/visibility/utils/recoveryStorage'

const { local, alarms, tabs } = vi.hoisted(() => ({
  local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
  alarms: { create: vi.fn(), clear: vi.fn() },
  tabs: { query: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { tabs, alarms, storage: { local } },
}))

const key = `${RECOVERY_PREFIX}7`
const report = {
  at: Date.now(),
  windowId: 2,
  snapshot: { author: 'Example', userId: '123', signals: { samples: [] } },
  runs: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('navigator', {
    locks: { request: (_key: string, run: () => Promise<void>) => run() },
  })
  tabs.query.mockResolvedValue([{ id: 7, windowId: 2 }])
  local.get.mockResolvedValue({ [key]: report })
})

test('a delayed expiry alarm retains the latest report until its own deadline', async () => {
  await restoreRecoveryAlarms(key)
  expect(local.remove).not.toHaveBeenCalled()
  expect(alarms.create).toHaveBeenCalledWith(key, {
    when: report.at + LOCAL_WINDOW_MS,
  })
})

test('startup removes expired and disconnected reports without touching other storage', async () => {
  const other = `${RECOVERY_PREFIX}8`

  local.get.mockResolvedValue({
    [key]: { ...report, at: report.at - LOCAL_WINDOW_MS },
    [other]: report,
    reading: {},
  })
  await restoreRecoveryAlarms()
  expect(local.remove.mock.calls).toEqual([[key], [other]])
  expect(alarms.create).not.toHaveBeenCalled()
})

test('a late edit cannot recreate recovery data after the profile tab closes', async () => {
  tabs.query.mockResolvedValue([])
  await updateRecovery(2, { key, update: () => report })
  expect(local.set).not.toHaveBeenCalled()
  expect(alarms.create).not.toHaveBeenCalled()
})

test('removal clears both the saved report and its deadline', async () => {
  await removeRecovery(key)
  expect(local.remove).toHaveBeenCalledWith(key)
  expect(alarms.clear).toHaveBeenCalledWith(key)
})
