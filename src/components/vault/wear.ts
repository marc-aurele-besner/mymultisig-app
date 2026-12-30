import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three'

// One strip of used steel that wraps once round a ring: x is the way round,
// y the way across. Painted once, then shared by the rings.
const WIDTH = 4096
const HEIGHT = 128

// Seeded, so the same scratches are there on every visit
const randomFrom = (seed: number) => {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

type Paint = (context: CanvasRenderingContext2D, random: () => number) => void

const strip = (seed: number, paint: Paint) => {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  if (context) paint(context, randomFrom(seed))
  const texture = new CanvasTexture(canvas)
  texture.wrapS = RepeatWrapping
  texture.anisotropy = 8
  return texture
}

const grey = (level: number, alpha: number) => `rgba(${level},${level},${level},${alpha})`

// Draws the same thing one lap earlier and later, so it closes round the ring
const wrapped = (context: CanvasRenderingContext2D, draw: () => void) => {
  for (const lap of [-WIDTH, 0, WIDTH]) {
    context.save()
    context.translate(lap, 0)
    draw()
    context.restore()
  }
}

// Fine lines left by the lathe, along the way round
const brushed: (count: number, strength: number) => Paint = (count, strength) => (context, random) => {
  for (let i = 0; i < count; i++) {
    const [x, y, length] = [random() * WIDTH, random() * HEIGHT, 200 + random() * 1800]
    context.fillStyle = grey(random() < 0.5 ? 0 : 255, random() * strength)
    const thickness = 0.5 + random() * 1.1
    wrapped(context, () => context.fillRect(x, y, length, thickness))
  }
}

// Soft patches: stains, polish left by hands, shallow dents
const patches: (count: number, size: number, stretch: number, color: (random: () => number) => string) => Paint =
  (count, size, stretch, color) => (context, random) => {
    for (let i = 0; i < count; i++) {
      const [x, y, radius] = [random() * WIDTH, random() * HEIGHT, size * (0.3 + random())]
      const long = 1 + random() * stretch
      const fill = context.createRadialGradient(0, 0, 0, 0, 0, radius)
      fill.addColorStop(0, color(random))
      fill.addColorStop(1, 'rgba(128,128,128,0)')
      wrapped(context, () => {
        context.translate(x, y)
        context.scale(long, 1)
        context.fillStyle = fill
        context.fillRect(-radius, -radius, radius * 2, radius * 2)
      })
    }
  }

// The same seed gives the same scratches in every strip, so a scratch is
// lighter, rougher and deeper in one place
const scratches: (color: string) => Paint = (color) => (context) => {
  const random = randomFrom(77)
  context.strokeStyle = color
  for (let i = 0; i < 170; i++) {
    const [x, y] = [random() * WIDTH, random() * HEIGHT]
    const [dx, dy] = [(random() - 0.5) * 190, (random() - 0.5) * 90]
    const bend = (random() - 0.5) * 16
    context.lineWidth = random() < 0.12 ? 2.2 : 0.7 + random() * 0.6
    context.globalAlpha = 0.25 + random() * 0.75
    wrapped(context, () => {
      context.beginPath()
      context.moveTo(x, y)
      context.quadraticCurveTo(x + dx / 2 + bend, y + dy / 2 + bend, x + dx, y + dy)
      context.stroke()
    })
  }
  context.globalAlpha = 1
}

// Rims are where hands and other metal rub first
const edges: (color: string) => Paint = (color) => (context, random) => {
  context.fillStyle = color
  for (let x = 0; x < WIDTH; x += 8) {
    context.fillRect(x, 0, 8, 2 + random() * 4)
    context.fillRect(x, HEIGHT, 8, -2 - random() * 4)
  }
}

const fill =
  (color: string): Paint =>
  (context) => {
    context.fillStyle = color
    context.fillRect(0, 0, WIDTH, HEIGHT)
  }

const layers =
  (...paints: Paint[]): Paint =>
  (context, random) =>
    paints.forEach((paint) => paint(context, random))

export interface Wear {
  map: Texture
  roughnessMap: Texture
  bumpMap: Texture
}

export const paintWear = (): Wear => {
  const map = strip(
    11,
    layers(
      fill('#dddcda'),
      // Oxide and grease, then spots rubbed back to bright steel
      patches(30, 80, 5, (random) => (random() < 0.7 ? 'rgba(96,92,88,0.3)' : 'rgba(140,112,88,0.2)')),
      patches(40, 90, 5, () => 'rgba(250,249,246,0.6)'),
      patches(150, 4, 0.4, () => 'rgba(44,36,30,0.7)'),
      brushed(1400, 0.035),
      edges('rgba(255,254,250,0.7)'),
      scratches('rgba(255,254,250,0.8)')
    )
  )
  map.colorSpace = SRGBColorSpace
  return {
    map,
    roughnessMap: strip(
      11,
      layers(
        fill(grey(60, 1)),
        patches(46, 80, 5, () => grey(150, 0.55)),
        patches(40, 90, 5, () => grey(40, 0.6)),
        patches(150, 4, 0.4, () => grey(235, 0.7)),
        brushed(1400, 0.08),
        scratches(grey(210, 0.7))
      )
    ),
    bumpMap: strip(
      23,
      layers(
        fill(grey(150, 1)),
        patches(40, 50, 3, (random) => grey(random() < 0.7 ? 90 : 190, 0.55)),
        brushed(1400, 0.05),
        scratches(grey(20, 0.9))
      )
    )
  }
}
