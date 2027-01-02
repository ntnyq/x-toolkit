import { clamp } from '@ntnyq/utils'
import * as v from 'valibot'
import { FloatingPositionSchema } from '~/schemas/preference/floatingPosition'
import {
  FLOATING_BUTTON_SIDE_GAP_PX,
  FLOATING_BUTTON_SIZE_PX,
  FLOATING_BUTTON_VERTICAL_GAP_PX,
  FLOATING_EDGE_GAP_PX,
  FLOATING_PANEL_GAP_PX,
  FLOATING_PANEL_MAX_HEIGHT_PX,
  FLOATING_PANEL_MAX_WIDTH_PX,
} from '../../constants/floatingPosition'

/**
 * Viewport edge to which the floating launcher can dock.
 */
export type FloatingEdge = FloatingPlacement['edge']

/**
 * Viewport-relative coordinates of the floating launcher's top-left corner.
 */
export type FloatingPosition = Pick<FloatingPlacement, 'x' | 'y'>

/**
 * Persisted launcher coordinates and the edge used to restore docking after a resize.
 */
export type FloatingPlacement = v.InferOutput<typeof FloatingPositionSchema>

/**
 * Viewport dimensions used to constrain the launcher and panel.
 */
interface FloatingViewport {
  /**
   * Available horizontal space in CSS pixels.
   */
  width: number
  /**
   * Available vertical space in CSS pixels.
   */
  height: number
}

/**
 * Validates persisted launcher coordinates before using them in CSS.
 *
 * @param value - Untrusted extension storage value.
 * @returns A saved placement, or undefined when it is missing or invalid.
 */
export function normalizeFloatingPlacement(
  value: unknown,
): FloatingPlacement | undefined {
  const result = v.safeParse(FloatingPositionSchema, value)

  return result.success ? result.output : undefined
}

/**
 * Constrains the button position, reducing the inset when space is limited.
 *
 * @param position - Requested button coordinates.
 * @param viewport - Current viewport dimensions in CSS pixels.
 * @returns Nonnegative coordinates, using zero on any axis shorter than the button.
 */
export function clampFloatingPosition(
  position: FloatingPosition,
  viewport: FloatingViewport,
): FloatingPosition {
  const maxX = Math.max(
    0,
    viewport.width - FLOATING_BUTTON_SIZE_PX - FLOATING_BUTTON_SIDE_GAP_PX,
  )
  const maxY = Math.max(
    0,
    viewport.height - FLOATING_BUTTON_SIZE_PX - FLOATING_BUTTON_VERTICAL_GAP_PX,
  )

  return {
    x: clamp(position.x, Math.min(FLOATING_BUTTON_SIDE_GAP_PX, maxX), maxX),
    y: clamp(position.y, Math.min(FLOATING_BUTTON_VERTICAL_GAP_PX, maxY), maxY),
  }
}

/**
 * Docks a button on a chosen edge while preserving its position along that edge.
 *
 * @param position - Current button coordinates.
 * @param viewport - Current viewport dimensions.
 * @param edge - Edge to preserve after docking or resizing.
 * @returns Visible coordinates on the requested edge.
 */
export function dockFloatingPosition(
  position: FloatingPosition,
  viewport: FloatingViewport,
  edge: FloatingEdge,
): FloatingPosition {
  return clampFloatingPosition(
    {
      x: edge === 'left' ? 0 : edge === 'right' ? viewport.width : position.x,
      y: edge === 'top' ? 0 : edge === 'bottom' ? viewport.height : position.y,
    },
    viewport,
  )
}

/**
 * Finds the nearest docking position, preferring a side on ties.
 *
 * @param position - Released button coordinates.
 * @param viewport - Current viewport dimensions.
 * @returns The edge with the shortest distance to the button.
 */
export function getNearestFloatingEdge(
  position: FloatingPosition,
  viewport: FloatingViewport,
): FloatingEdge {
  const { x, y } = clampFloatingPosition(position, viewport)
  const min = clampFloatingPosition({ x: 0, y: 0 }, viewport)
  const max = clampFloatingPosition(
    { x: viewport.width, y: viewport.height },
    viewport,
  )
  const distances: [FloatingEdge, number][] = [
    ['left', x - min.x],
    ['right', max.x - x],
    ['top', y - min.y],
    ['bottom', max.y - y],
  ]

  return distances.reduce((nearest, candidate) =>
    candidate[1] < nearest[1] ? candidate : nearest,
  )[0]
}

/**
 * Places the panel above or below the button, using the larger available space.
 *
 * @param position - Visible button coordinates.
 * @param viewport - Current viewport dimensions.
 * @returns Fixed-position styles that keep the panel within the viewport.
 */
export function getFloatingPanelStyle(
  position: FloatingPosition,
  viewport: FloatingViewport,
) {
  const width = clamp(
    viewport.width - FLOATING_EDGE_GAP_PX * 2,
    0,
    FLOATING_PANEL_MAX_WIDTH_PX,
  )
  const above = Math.max(
    0,
    position.y - FLOATING_PANEL_GAP_PX - FLOATING_EDGE_GAP_PX,
  )
  const below = Math.max(
    0,
    viewport.height
      - position.y
      - FLOATING_BUTTON_SIZE_PX
      - FLOATING_PANEL_GAP_PX
      - FLOATING_EDGE_GAP_PX,
  )
  const left = Math.max(
    FLOATING_EDGE_GAP_PX,
    Math.min(
      position.x + FLOATING_BUTTON_SIZE_PX / 2 - width / 2,
      viewport.width - width - FLOATING_EDGE_GAP_PX,
    ),
  )

  return {
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${Math.min(FLOATING_PANEL_MAX_HEIGHT_PX, Math.max(above, below))}px`,
    ...(above >= below
      ? { bottom: `${viewport.height - position.y + FLOATING_PANEL_GAP_PX}px` }
      : {
          top: `${position.y + FLOATING_BUTTON_SIZE_PX + FLOATING_PANEL_GAP_PX}px`,
        }),
  }
}
