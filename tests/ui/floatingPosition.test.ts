import { expect, test } from 'vitest'
import {
  clampFloatingPosition,
  dockFloatingPosition,
  getFloatingPanelStyle,
  getNearestFloatingEdge,
} from '../../utils/ui/floatingPosition'

/**
 * Test viewport in CSS pixels for launcher bounds and panel placement.
 */
const viewport = { width: 1000, height: 800 }

test('released buttons dock to the nearest of all four edges', () => {
  for (const [position, edge, expected] of [
    [{ x: 60, y: 300 }, 'left', { x: 20, y: 300 }],
    [{ x: 850, y: 300 }, 'right', { x: 925, y: 300 }],
    [{ x: 400, y: 60 }, 'top', { x: 400, y: 12 }],
    [{ x: 400, y: 650 }, 'bottom', { x: 400, y: 733 }],
  ] as const) {
    expect(getNearestFloatingEdge(position, viewport)).toBe(edge)
    expect(dockFloatingPosition(position, viewport, edge)).toStrictEqual(
      expected,
    )
  }
})

test('corner ties consistently prefer a side edge', () => {
  expect(getNearestFloatingEdge({ x: 20, y: 12 }, viewport)).toBe('left')
  expect(getNearestFloatingEdge({ x: 925, y: 733 }, viewport)).toBe('right')
})

test('dragging beyond the viewport keeps the entire button visible', () => {
  expect(clampFloatingPosition({ x: -200, y: 1200 }, viewport)).toStrictEqual({
    x: 20,
    y: 733,
  })
  expect(clampFloatingPosition({ x: 1200, y: -200 }, viewport)).toStrictEqual({
    x: 925,
    y: 12,
  })
})

test('resizing retains the docked edge and clamps the other coordinate', () => {
  const narrow = { width: 320, height: 240 }

  expect(
    dockFloatingPosition({ x: 925, y: 500 }, narrow, 'right'),
  ).toStrictEqual({
    x: 245,
    y: 173,
  })
  expect(
    dockFloatingPosition({ x: 245, y: 100 }, viewport, 'right'),
  ).toStrictEqual({ x: 925, y: 100 })
  expect(
    dockFloatingPosition({ x: 900, y: 733 }, narrow, 'bottom'),
  ).toStrictEqual({
    x: 245,
    y: 173,
  })
})

test('tiny viewports do not produce negative button coordinates', () => {
  expect(
    clampFloatingPosition({ x: 500, y: -500 }, { width: 40, height: 30 }),
  ).toStrictEqual({ x: 0, y: 0 })
})

test('panels open below top-docked buttons and above bottom-docked buttons', () => {
  expect(getFloatingPanelStyle({ x: 400, y: 12 }, viewport)).toStrictEqual({
    left: '247.5px',
    width: '360px',
    maxHeight: '640px',
    top: '79px',
  })
  expect(getFloatingPanelStyle({ x: 400, y: 733 }, viewport)).toStrictEqual({
    left: '247.5px',
    width: '360px',
    maxHeight: '640px',
    bottom: '79px',
  })
})

test('panels stay on-screen at either side in narrow windows', () => {
  const narrow = { width: 320, height: 480 }

  for (const x of [20, 245]) {
    expect(getFloatingPanelStyle({ x, y: 200 }, narrow)).toStrictEqual({
      left: '8px',
      width: '304px',
      maxHeight: '205px',
      top: '267px',
    })
  }
})
