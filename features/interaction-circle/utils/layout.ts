/**
 * Build a square in unit coordinates. The owner always occupies index zero.
 * @param count - Ranked peers, excluding the owner.
 * @param caption - Reserve a strip below the outermost ring for two lines.
 * @returns Circles in ranking order, clockwise from the top of each ring.
 */
export function getCircleLayout(count: number, caption = false) {
  const rings = []
  // One inner portrait radius is the layout unit. The owner is 50% larger.
  const gap = 0.09
  let edge = 1.5
  let radius = 1
  let capacity = 0

  while (capacity < count) {
    const orbit = edge + gap + radius
    // Adjacent centers must clear a full diameter along the chord.
    const slots = Math.floor(Math.PI / Math.asin((radius + gap / 2) / orbit))

    rings.push({ orbit, radius, slots })
    capacity += slots
    edge = orbit + radius
    // Reduce each ring by 16% with a floor for dense pictures.
    radius = Math.max(0.32, radius * 0.84)
  }

  const center = caption ? 0.44 : 0.5
  const scale = (center - 0.025) / edge
  const points = [{ x: 0.5, y: center, radius: 1.5 * scale }]
  let remaining = count

  for (const ring of rings) {
    // Share unused slots proportionally so the last ring is never nearly empty.
    const size = Math.round((remaining * ring.slots) / capacity)

    remaining -= size
    capacity -= ring.slots

    for (let index = 0; index < size; index++) {
      const angle = (2 * Math.PI * index) / size

      points.push({
        x: 0.5 + Math.sin(angle) * ring.orbit * scale,
        y: center - Math.cos(angle) * ring.orbit * scale,
        radius: ring.radius * scale,
      })
    }
  }

  return points
}
