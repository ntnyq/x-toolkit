import { expect, test, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { useCircleTask } from '~/features/interaction-circle/composables/useCircleTask'

const sendMessage = vi.hoisted(() => vi.fn())

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage } },
}))
vi.mock('vue', async importOriginal => ({
  ...(await importOriginal<typeof import('vue')>()),
  onMounted: vi.fn(),
}))

test('polls only counters until idle, then loads one final ranking and stops', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  const running = { ok: true, activeRunId: 'run', runs: [] }
  const final = { ok: true, runs: [], ranking: [{ peerId: '3' }] }

  sendMessage
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(final)

  try {
    const task = scope.run(useCircleTask)!

    task.viewerId.value = '1'
    await nextTick()
    await vi.advanceTimersByTimeAsync(9000)
    expect(sendMessage.mock.calls.map(([request]) => request.type)).toEqual([
      'circle-query',
      'circle-progress',
      'circle-progress',
      'circle-query',
    ])
    expect(sendMessage.mock.calls[1]?.[0]).toEqual({
      type: 'circle-progress',
      ownerId: '1',
    })
    expect(task.result.value).toEqual(final)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

test('retries transient progress errors and clears feedback after the final query', async () => {
  vi.useFakeTimers()
  const scope = effectScope()

  try {
    const task = scope.run(useCircleTask)!

    sendMessage
      .mockReset()
      .mockResolvedValueOnce({ ok: true, activeRunId: '1' })
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, ranking: [] })
    task.viewerId.value = '1'
    await nextTick()
    await vi.advanceTimersByTimeAsync(1500)
    expect(task.requestError.value).toBe('errors.actionFailed')
    await vi.advanceTimersByTimeAsync(1500)
    expect(task.requestError.value).toBeUndefined()
    expect(task.result.value?.ranking).toEqual([])
    expect(sendMessage).toHaveBeenCalledTimes(4)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

test('bounds retry attempts and recalculates preset dates across midnight', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 2, 8, 23, 59))
  const scope = effectScope()

  try {
    const task = scope.run(useCircleTask)!

    sendMessage.mockReset().mockRejectedValue(new Error('unavailable'))
    task.viewerId.value = '1'
    task.period.value = 1
    expect(task.range.value?.startMs).toBe(new Date(2026, 2, 8).getTime())
    await nextTick()
    await vi.advanceTimersByTimeAsync(30000)
    expect(sendMessage).toHaveBeenCalledTimes(4)
    vi.setSystemTime(new Date(2026, 2, 9, 0, 1))
    await task.refresh()
    expect(task.range.value?.startMs).toBe(new Date(2026, 2, 9).getTime())
  } finally {
    scope.stop()
    vi.useRealTimers()
    sendMessage.mockReset()
  }
})

test('preserves the stop command after retries are exhausted and rejects duplicate starts', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  const task = scope.run(useCircleTask)!

  try {
    sendMessage
      .mockReset()
      .mockResolvedValueOnce({ ok: true, activeRunId: 'running', runs: [] })
      .mockRejectedValue(new Error('offline'))
    task.accounts.value = [{ viewerId: '1', connected: true, handle: 'sample' }]
    task.viewerId.value = '1'
    await nextTick()
    await vi.advanceTimersByTimeAsync(30000)
    expect(sendMessage).toHaveBeenCalledTimes(5)
    expect(task.activeRunId.value).toBe('running')
    await task.executeCircleAction('start')
    expect(sendMessage).toHaveBeenCalledTimes(5)
    sendMessage.mockResolvedValue({ ok: true, runs: [] })
    await task.executeCircleAction('cancel')
    expect(sendMessage).toHaveBeenNthCalledWith(6, {
      type: 'circle-cancel',
      runId: 'running',
    })
    expect(task.activeRunId.value).toBeUndefined()
  } finally {
    scope.stop()
    vi.useRealTimers()
    sendMessage.mockReset()
  }
})

test('refreshes visible calendar presets on consecutive local midnights without user input', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 2, 7, 23, 59, 59))
  const scope = effectScope()

  try {
    const task = scope.run(useCircleTask)!

    task.period.value = 1

    for (const day of [8, 9]) {
      const midnight = new Date(2026, 2, day).getTime()

      await vi.advanceTimersByTimeAsync(midnight - Date.now())
      expect(task.range.value?.startMs).toBe(midnight)
    }
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

test.each(['idle', 'cancel', 'missing', 'offline', 'invalid'])(
  'tracks a running task independently of expired custom dates (%s)',
  async mode => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 8, 23, 59, 59))
    const scope = effectScope()
    const task = scope.run(useCircleTask)!

    try {
      const running = { ok: true, activeRunId: 'running', runs: [] }

      sendMessage
        .mockReset()
        .mockResolvedValueOnce(running)
        .mockResolvedValue({ ok: true })
      task.accounts.value = [
        { viewerId: '1', connected: true, handle: 'sample' },
      ]
      task.viewerId.value = '1'
      task.period.value = 0
      task.start.value = task.earliestDay.value
      await nextTick()

      if (mode === 'cancel' || mode === 'missing') {
        sendMessage.mockResolvedValueOnce(running)
      }

      if (mode === 'offline') {
        sendMessage.mockRejectedValueOnce(new Error('offline'))
      }

      if (mode === 'invalid') {
        task.end.value = ''
        await nextTick()
      } else {
        await vi.advanceTimersByTimeAsync(1000)
      }

      expect(task.range.value).toBeUndefined()
      expect(sendMessage).toHaveBeenLastCalledWith({
        type: 'circle-progress',
        ownerId: '1',
      })

      if (mode === 'cancel' || mode === 'missing') {
        sendMessage.mockResolvedValueOnce(
          mode === 'missing' ? { ok: false, error: 'missing' } : { ok: true },
        )
        await task.executeCircleAction('cancel')
      } else {
        await vi.advanceTimersByTimeAsync(3000)
      }

      expect(task.activeRunId.value).toBeUndefined()
      expect(task.requestError.value).toBeUndefined()
      expect(
        sendMessage.mock.calls.filter(([msg]) => msg.type === 'circle-query'),
      ).toHaveLength(1)
    } finally {
      scope.stop()
      vi.useRealTimers()
      sendMessage.mockReset()
    }
  },
)

test('cancels the exact pending ranking and coalesces filter changes before unmount', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  const task = scope.run(useCircleTask)!
  const delayed = Promise.withResolvers<unknown>()

  sendMessage
    .mockReset()
    .mockImplementation(msg =>
      msg.type === 'circle-query'
        ? delayed.promise
        : Promise.resolve({ ok: true }),
    )

  try {
    task.viewerId.value = '1'
    await nextTick()
    const initial = sendMessage.mock.calls[0]![0]

    for (const limit of [100, 200, 500] as const) {
      task.limit.value = limit
      await nextTick()
      await vi.advanceTimersByTimeAsync(20)
    }

    expect(sendMessage).toHaveBeenNthCalledWith(2, {
      type: 'circle-cancel-query',
      requestId: initial.requestId,
    })
    expect(sendMessage).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(130)
    expect(sendMessage.mock.calls[2]?.[0]).toMatchObject({ limit: 500 })
    scope.stop()
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'circle-cancel-query',
      requestId: sendMessage.mock.calls[2]?.[0].requestId,
    })
    delayed.resolve({ ok: true, runs: [], ranking: [{}] })
    await nextTick()
    expect(task.result.value).toBeUndefined()
  } finally {
    scope.stop()
    vi.useRealTimers()
    sendMessage.mockReset()
  }
})

test.each(['invalid', 'failure'])(
  'releases portraits after prolonged %s and never closes them twice',
  async mode => {
    vi.useFakeTimers()
    const scope = effectScope()
    const task = scope.run(useCircleTask)!
    const close = vi.fn()

    try {
      sendMessage.mockReset().mockRejectedValue(new Error('offline'))
      task.viewerId.value = '1'
      await nextTick()
      task.avatars.set('1', { close } as unknown as ImageBitmap)

      if (mode === 'invalid') {
        task.period.value = 0
        task.start.value = ''
        await nextTick()
        await vi.advanceTimersByTimeAsync(59999)
      }

      expect(close).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(15000)
      expect(task.avatars.size).toBe(0)
      scope.stop()
      expect(close).toHaveBeenCalledOnce()
    } finally {
      scope.stop()
      vi.useRealTimers()
      sendMessage.mockReset()
    }
  },
)
