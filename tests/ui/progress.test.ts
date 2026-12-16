import { expect, test } from 'vitest'
import { getProgressPercent } from '../../utils/ui/progress'

test('segment and frame counts produce bounded progress', () => {
  expect(getProgressPercent(0, 8)).toBe(0)
  expect(getProgressPercent(1, 8)).toBe(12.5)
  expect(getProgressPercent(-1, 8)).toBe(0)
  expect(getProgressPercent(9, 8)).toBe(100)
})

test('unavailable or invalid counts use indeterminate progress', () => {
  expect(getProgressPercent(1)).toBeNull()
  expect(getProgressPercent(0, 0)).toBeNull()
  expect(getProgressPercent(1, -1)).toBeNull()
  expect(getProgressPercent(1, Infinity)).toBeNull()
  expect(getProgressPercent(Number.NaN, 2)).toBeNull()
})
