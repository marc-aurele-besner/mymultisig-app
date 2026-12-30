import { describe, expect, it } from 'vitest'

import { RINGS, buildRing } from './rings'

const built = RINGS.map((_, i) => buildRing(i))

// Distances from the centre (any direction) and from the axis, over all metal
const reach = (index: number) => {
  let farthest = 0
  let narrowest = Infinity
  ;[built[index].metal, built[index].stones].forEach((geometry) => {
    const { position } = geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
      farthest = Math.max(farthest, Math.hypot(x, y, z))
      narrowest = Math.min(narrowest, Math.hypot(x, y))
    }
  })
  return { farthest, narrowest }
}

describe('buildRing', () => {
  it('lets every ring turn freely inside the one around it', () => {
    expect(reach(1).farthest).toBeLessThan(reach(0).narrowest)
    expect(reach(2).farthest).toBeLessThan(reach(1).narrowest)
  })

  it('only produces numbers the GPU can draw', () => {
    built.forEach((ring) =>
      Object.values(ring).forEach((geometry) => {
        ;['position', 'normal', 'uv'].forEach((name) => {
          expect(geometry.attributes[name].array.every(Number.isFinite)).toBe(true)
        })
      })
    )
  })

  it('stays light enough for a phone', () => {
    const triangles = built
      .flatMap((ring) => [ring.metal, ring.stones])
      .reduce((sum, geometry) => sum + (geometry.index?.count ?? 0) / 3, 0)
    expect(triangles).toBeLessThan(250_000)
  })
})
