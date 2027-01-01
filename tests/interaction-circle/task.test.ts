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
