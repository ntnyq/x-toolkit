import { afterEach, expect, test, vi } from 'vitest'
import {
  findPlayerActions,
  playerActions,
} from '../../features/player/utils/commands'

afterEach(() => {
  playerActions.clear()
  vi.unstubAllGlobals()
})

test('avoids ambiguous videos and rejects recycled sources after focus moves to search', () => {
  const first = {
    isConnected: true,
    paused: false,
    src: 'one',
    getBoundingClientRect() {
      return {
        width: 500,
        height: 320,
        right: 500,
        bottom: 320,
        top: 0,
        left: 0,
      }
    },
  }
  const second = { ...first, src: 'two' }
  const page = { activeElement: undefined as unknown }

  vi.stubGlobal('document', page)
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal('innerHeight', 600)
  vi.stubGlobal('getComputedStyle', () => ({
    visibility: 'visible',
  }))
  const binding = { floating: false, changeRate: vi.fn() }

  playerActions.set(first as HTMLVideoElement, () => binding)
  playerActions.set(second as HTMLVideoElement, () => ({
    ...binding,
  }))
  expect(findPlayerActions()).toBeUndefined()
  second.paused = true
  expect(findPlayerActions()?.()).toBe(binding)
  page.activeElement = second
  const read = findPlayerActions()

  page.activeElement = undefined
  expect(read?.()).not.toBe(binding)
  expect(read?.()).toBeDefined()
  second.src = 'new'
  expect(read?.()).toBeUndefined()
  const next = findPlayerActions()

  playerActions.delete(first as HTMLVideoElement)
  expect(next?.()).toBeUndefined()
})
