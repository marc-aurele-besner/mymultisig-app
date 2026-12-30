import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  CatmullRomCurve3,
  ExtrudeGeometry,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3
} from 'three'

// The three rings as jewellery: polished rails around dark, carved channels.
// Everything is measured in units of the outermost radius.

// Inner and outer radius of each owner's ring, outermost first
export const RINGS = [
  { inner: 0.86, outer: 1 },
  { inner: 0.68, outer: 0.82 },
  { inner: 0.5, outer: 0.64 }
]
// How often each owner's name appears round their ring, with carving in between
export const NAMES = [4, 4, 3]
// Room kept free for one name, and the channel in the faces that holds the names, measured from the ring's edge
export const NAME_SPACE = 0.66
export const NAME_BAND = { from: 0.053, to: 0.117 }

const WIDTH = 0.14
const DEPTH = 0.2
const CORNER = 0.012
const SEGMENTS = 192
const TAU = Math.PI * 2

// `x` runs along a side of the cross-section, `h` rises out of the metal
type Local = [x: number, h: number]
// Lines with a soft bend between them; a new line starts a hard edge
type Profile = (turn: number) => Local[][]

interface Side {
  origin: [r: number, z: number]
  along: [r: number, z: number]
  up: [r: number, z: number]
}

// Counter-clockwise round the cross-section, so (way round, x, h) is right-handed
const sidesOf = ({ inner, outer }: { inner: number; outer: number }) => ({
  back: { origin: [inner, -DEPTH / 2], along: [1, 0], up: [0, -1] } as Side,
  rim: { origin: [outer, -DEPTH / 2], along: [0, 1], up: [1, 0] } as Side,
  front: { origin: [outer, DEPTH / 2], along: [-1, 0], up: [0, 1] } as Side,
  bore: { origin: [inner, DEPTH / 2], along: [0, -1], up: [-1, 0] } as Side
})

const toSection = ({ origin, along, up }: Side, x: number, h: number): [number, number] => [
  origin[0] + along[0] * x + up[0] * h,
  origin[1] + along[1] * x + up[1] * h
]

// Recesses are oxidised, whatever stands out has been polished by wear
const OXIDE = 0.1
const FLOOR = -0.014
const shadeAt = (h: number) => {
  const t = Math.min(1, Math.max(0, (h - FLOOR) / -FLOOR))
  return OXIDE + (1 - OXIDE) * t * t
}

class Builder {
  private positions: number[] = []
  private normals: number[] = []
  private uvs: number[] = []
  private colors: number[] = []
  private indices: number[] = []

  private vertex(turn: number, side: Side, local: [number, number], normal: [number, number, number], uv: Local, shade: number) {
    const [r, z] = toSection(side, local[0], local[1])
    const angle = turn * TAU
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const [ns, nx, nh] = normal
    const nr = side.along[0] * nx + side.up[0] * nh
    this.positions.push(r * cos, r * sin, z)
    this.normals.push(nr * cos - ns * sin, nr * sin + ns * cos, side.along[1] * nx + side.up[1] * nh)
    this.uvs.push(uv[0], uv[1])
    this.colors.push(shade, shade, shade)
  }

  // Sweeps a profile once round the ring
  sweep(side: Side, profile: Profile, uAt: (turn: number) => number = (turn) => turn) {
    const first = profile(0)
    first.forEach((line, l) => {
      const base = this.positions.length / 3
      for (let i = 0; i <= SEGMENTS; i++) {
        const turn = i / SEGMENTS
        const points = i === 0 ? line : profile(turn)[l]
        points.forEach((point, p) => {
          const before = points[Math.max(0, p - 1)]
          const after = points[Math.min(points.length - 1, p + 1)]
          const [dx, dh] = [after[0] - before[0], after[1] - before[1]]
          const length = Math.hypot(dx, dh) || 1
          this.vertex(turn, side, point, [0, -dh / length, dx / length], [uAt(turn), p / (points.length - 1)], shadeAt(point[1]))
          if (i < SEGMENTS && p < points.length - 1) {
            const a = base + i * points.length + p
            const b = a + points.length
            this.indices.push(a, b, a + 1, b, b + 1, a + 1)
          }
        })
      }
    })
    return this
  }

  // Bends a flat ornament (x = way round, y = across, z = up) onto a side
  place(source: BufferGeometry, side: Side, radius: number, turn: number, x: number, h: number) {
    const base = this.positions.length / 3
    const { position, normal } = source.attributes
    for (let i = 0; i < position.count; i++) {
      const [s, across, up] = [position.getX(i), x + position.getY(i), h + position.getZ(i)]
      this.vertex(
        turn + s / (radius * TAU),
        side,
        [across, up],
        [normal.getX(i), normal.getY(i), normal.getZ(i)],
        [turn + (s + up) / (radius * TAU), (across + up) / DEPTH],
        shadeAt(up)
      )
    }
    if (source.index) for (let i = 0; i < source.index.count; i++) this.indices.push(base + source.index.getX(i))
    else for (let i = 0; i < position.count; i++) this.indices.push(base + i)
    return this
  }

  build() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3))
    geometry.setIndex(this.indices)
    return geometry
  }
}

// A line that swells by `bulge` in the middle: rounded, so it catches the light
const crowned = (from: Local, to: Local, bulge: number, steps = 6): Local[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t + bulge * 4 * t * (1 - t)]
  })

const channel = (from: number, to: number, depth: number): Local[][] => [
  [[from, 0], [from + 0.002, -depth]],
  [[from + 0.002, -depth], [to - 0.002, -depth]],
  [[to - 0.002, -depth], [to, 0]]
]

const BEADS = { from: 0.027, to: 0.044 }

const faceProfile: Profile = () => [
  crowned([CORNER, 0], [BEADS.from, 0], 0.004),
  ...channel(BEADS.from, BEADS.to, 0.01),
  crowned([BEADS.to, 0], [NAME_BAND.from, 0], 0.003),
  ...channel(NAME_BAND.from, NAME_BAND.to, 0.012),
  crowned([NAME_BAND.to, 0], [WIDTH - CORNER, 0], 0.003)
]

const RIM = { from: 0.032, to: DEPTH - 0.032 }
const framedRim: Profile = () => [
  crowned([CORNER, 0], [RIM.from, 0], 0.005),
  ...channel(RIM.from, RIM.to, -FLOOR),
  crowned([RIM.to, 0], [DEPTH - CORNER, 0], 0.005)
]

// The middle ring: one groove that wanders round a satin band
const GROOVE = 0.011
const wander = (turn: number) =>
  DEPTH / 2 + 0.034 * Math.sin(turn * TAU * 5) + 0.014 * Math.sin(turn * TAU * 8 + 1)
const wavyRim: Profile = (turn) => {
  const x = wander(turn)
  return [
    crowned([CORNER, 0], [x - GROOVE - 0.005, 0.001], 0.009, 10),
    [[x - GROOVE - 0.005, 0.001], [x - GROOVE, -0.004], [x - GROOVE + 0.001, -0.02]],
    [[x - GROOVE + 0.001, -0.02], [x + GROOVE - 0.001, -0.02]],
    [[x + GROOVE - 0.001, -0.02], [x + GROOVE, -0.004], [x + GROOVE + 0.005, 0.001]],
    crowned([x + GROOVE + 0.005, 0.001], [DEPTH - CORNER, 0], 0.009, 10)
  ]
}

const boreProfile: Profile = () => [crowned([CORNER, 0], [DEPTH - CORNER, 0], 0.006, 8)]

// Rounds the edge between the end of one side and the start of the next
const corner = (builder: Builder, side: Side, length: number) =>
  builder.sweep(side, () => [
    [
      [length - CORNER, 0],
      [length - CORNER * 0.62, -CORNER * 0.08],
      [length - CORNER * 0.29, -CORNER * 0.29],
      [length - CORNER * 0.08, -CORNER * 0.62],
      [length, -CORNER]
    ]
  ])

// A raised triangle with a triangle cut out of it, pointing up or down
const triangle = (base: number, height: number, stroke: number, rise: number, flip: boolean) => {
  const y = flip ? -1 : 1
  const at = (inset: number): [number, number][] => [
    [-base / 2 + inset * 1.7, y * (-height / 2 + inset)],
    [base / 2 - inset * 1.7, y * (-height / 2 + inset)],
    [0, y * (height / 2 - inset * 2.1)]
  ]
  const trace = <T extends Path>(path: T, points: [number, number][]) => {
    points.forEach(([px, py], i) => (i ? path.lineTo(px, py) : path.moveTo(px, py)))
    path.closePath()
    return path
  }
  const shape = trace(new Shape(), at(0))
  shape.holes.push(trace(new Path(), at(stroke)))
  const bevel = stroke * 0.28
  return new ExtrudeGeometry(shape, {
    depth: rise - bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2
  })
}

const strand = (points: Vector3[], radius: number) =>
  new TubeGeometry(new CatmullRomCurve3(points), points.length * 2, radius, 7)

// Two strands that pass over and under each other between `-length / 2` and `length / 2`
const braid = (length: number, waves: number, swing: number, radius: number) =>
  [1, -1].map((way) =>
    strand(
      Array.from({ length: waves * 8 + 1 }, (_, i) => {
        const phase = (i / 8) * TAU
        const s = length * (i / (waves * 8) - 0.5)
        return new Vector3(s, way * swing * Math.sin(phase), way * radius * 0.6 * Math.cos(phase))
      }),
      radius
    )
  )

export interface RingGeometry {
  metal: BufferGeometry
  stones: BufferGeometry
  // Strips that carry the owner's name, and the channel floor that lights up
  names: BufferGeometry
  inlay: BufferGeometry
  // A plain hoop for finding which ring the pointer is on
  hit: BufferGeometry
}

export const buildRing = (index: number): RingGeometry => {
  const ring = RINGS[index]
  const { inner, outer } = ring
  const sides = sidesOf(ring)
  const metal = new Builder()
  const stones = new Builder()

  metal
    .sweep(sides.back, faceProfile, (turn) => turn + 0.31)
    .sweep(sides.rim, index === 1 ? wavyRim : framedRim)
    .sweep(sides.front, faceProfile, (turn) => turn + 0.57)
    .sweep(sides.bore, boreProfile, (turn) => turn + 0.13)
  corner(metal, sides.back, WIDTH)
  corner(metal, sides.rim, DEPTH)
  corner(metal, sides.front, WIDTH)
  corner(metal, sides.bore, DEPTH)

  // Only the part that shows above the metal
  const bead = (radius: number) =>
    new SphereGeometry(radius, 8, 3, 0, TAU, 0, Math.PI * 0.62).rotateX(Math.PI / 2)
  const setting = (radius: number) => new TorusGeometry(radius, radius * 0.24, 6, 16)
  const stone = (radius: number) =>
    new CylinderGeometry(radius * 0.55, radius, radius * 0.7, 8).rotateX(Math.PI / 2).toNonIndexed()
  const jewel = (side: Side, radius: number, turn: number, x: number, h: number, size: number) => {
    metal.place(setting(size), side, radius, turn, x, h)
    const cut = stone(size)
    cut.computeVertexNormals()
    stones.place(cut, side, radius, turn, x, h + size * 0.3)
  }

  // Faces: a row of beads all the way, carving between the names
  const middle = (NAME_BAND.from + NAME_BAND.to) / 2
  const names = NAMES[index]
  ;[
    { side: sides.front, start: 0.25, beads: outer - (BEADS.from + BEADS.to) / 2, centre: outer - middle },
    { side: sides.back, start: 0, beads: inner + (BEADS.from + BEADS.to) / 2, centre: inner + middle }
  ].forEach(({ side, start, beads, centre }) => {
    const count = Math.round((beads * TAU) / 0.0215)
    const small = bead(0.0078)
    for (let i = 0; i < count; i++) metal.place(small, side, beads, i / count, (BEADS.from + BEADS.to) / 2, -0.004)

    // What the name leaves free of its share of the ring
    const length = (centre * TAU) / names - NAME_SPACE
    for (let n = 0; n < names; n++) {
      const turn = start + n / names
      const place = (geometry: BufferGeometry, s: number, x = 0, h = -0.012) =>
        metal.place(geometry, side, centre, turn + s / (centre * TAU), middle + x, h)
      if (index === 0) {
        const pitch = 0.042
        const pieces = Math.floor(length / pitch) | 1
        const kinds = [false, true].map((flip) => triangle(0.07, 0.052, 0.0085, 0.014, flip))
        for (let i = 0; i < pieces; i++) place(kinds[i % 2], (i - (pieces - 1) / 2) * pitch)
      } else if (index === 1) {
        const waves = Math.max(2, Math.round(length / 0.15))
        const points = Array.from({ length: waves * 8 + 1 }, (_, i) => {
          const phase = (i / 8) * TAU
          return new Vector3(length * (i / (waves * 8) - 0.5), 0.019 * Math.sin(phase), 0)
        })
        place(strand(points, 0.0065), 0, 0, -0.008)
        for (let i = 0; i < waves * 2; i++) {
          place(bead(0.0095), length * ((i + 0.5) / (waves * 2) - 0.5), i % 2 ? 0.013 : -0.013, -0.009)
        }
      } else {
        const waves = Math.max(2, Math.round(length / 0.15))
        braid(length, waves, 0.02, 0.0062).forEach((piece) => place(piece, 0, 0, -0.006))
      }
      ;[-1, 1].forEach((end) =>
        jewel(side, centre, turn + (end * (length / 2 + 0.03)) / (centre * TAU), middle, -0.006, 0.0165)
      )
    }
  })

  // Rim: the ring's own carving, all the way round
  if (index === 0) {
    const count = 88
    const kinds = [false, true].map((flip) => triangle(0.122, 0.124, 0.0155, 0.017, flip))
    for (let i = 0; i < count; i++) {
      metal.place(kinds[i % 2], sides.rim, outer, i / count, DEPTH / 2, FLOOR)
      metal.place(bead(0.0095), sides.rim, outer, i / count, DEPTH / 2 + (i % 2 ? 0.024 : -0.024), FLOOR + 0.004)
    }
  } else if (index === 2) {
    const count = 14
    const share = (outer * TAU) / count
    const pieces = braid(share, 1, 0.046, 0.0135)
    for (let i = 0; i < count; i++) {
      pieces.forEach((piece) => metal.place(piece, sides.rim, outer, i / count, DEPTH / 2, -0.003))
      ;[-0.25, 0.25].forEach((offset) =>
        jewel(sides.rim, outer, (i + offset) / count, DEPTH / 2, FLOOR + 0.006, 0.02)
      )
    }
  }

  // Just above the floors, so they never fight with the metal for depth
  const lift = 0.0015
  const nameHeight = -0.012 + lift
  // Both read with their feet towards the core
  const nameStrips = new Builder()
    .sweep(sides.front, () => [[[NAME_BAND.to, nameHeight], [NAME_BAND.from, nameHeight]]], (turn) => 1.25 - turn)
    .sweep(sides.back, () => [[[NAME_BAND.from, nameHeight], [NAME_BAND.to, nameHeight]]])

  const inlay = new Builder().sweep(sides.rim, (turn) => {
    if (index !== 1) return [[[RIM.from + 0.003, FLOOR + lift], [RIM.to - 0.003, FLOOR + lift]]]
    const x = wander(turn)
    return [[[x - GROOVE + 0.001, -0.02 + lift], [x + GROOVE - 0.001, -0.02 + lift]]]
  })

  const hit = new Builder()
  ;(
    [
      [sides.back, WIDTH],
      [sides.rim, DEPTH],
      [sides.front, WIDTH],
      [sides.bore, DEPTH]
    ] as const
  ).forEach(([side, length]) => hit.sweep(side, () => [[[0, 0], [length, 0]]]))

  return { metal: metal.build(), stones: stones.build(), names: nameStrips.build(), inlay: inlay.build(), hit: hit.build() }
}
