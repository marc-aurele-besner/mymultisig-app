import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CustomBlending,
  DoubleSide,
  Euler,
  Group,
  IcosahedronGeometry,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Points,
  Quaternion,
  Raycaster,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer
} from 'three'

import { IDLE_LOOK, clamp01, legAt, lerp, mixLooks, ramp, type VaultLook } from './script'
import {
  TRAIL,
  coreFragment,
  coreVertex,
  emberFragment,
  emberVertex,
  engravingFragment,
  engravingVertex,
  haloFragment,
  haloVertex
} from './shaders'
import { paintWear } from './wear'
import { allStages, setScene, type Stage, type VaultScene } from './stages'

const FOV = 30
const SEGMENTS = 160
const DEPTH = 0.11
const BEVEL = 0.014
// Inner and outer radius of each owner's ring, outermost first
const RINGS = [
  { inner: 0.86, outer: 1 },
  { inner: 0.68, outer: 0.82 },
  { inner: 0.5, outer: 0.64 }
]
const CORE_RADIUS = 0.29
// Where each ring rests while its owner has not approved
const RESTING = [
  { axis: new Vector3(1, 0.35, 0).normalize(), angle: 1.02 },
  { axis: new Vector3(-0.4, 1, 0).normalize(), angle: 1.12 },
  { axis: new Vector3(0.8, -0.9, 0).normalize(), angle: 0.92 }
]
// Full frame rate while the visitor is doing something, half of it afterwards
const IDLE_AFTER_MS = 5000

type Point = [number, number]

// Sweeps line segments of a (radius, z) profile around the z axis. Every
// segment keeps its own flat normal across the profile, so bevels stay crisp.
const revolve = (segments: [Point, Point][], uAt: (turn: number, segment: number) => number) => {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  segments.forEach(([a, b], segment) => {
    const base = positions.length / 3
    const dr = b[0] - a[0]
    const dz = b[1] - a[1]
    const length = Math.hypot(dr, dz)
    const nr = dz / length
    const nz = -dr / length
    for (let i = 0; i <= SEGMENTS; i++) {
      const turn = i / SEGMENTS
      const cos = Math.cos(turn * Math.PI * 2)
      const sin = Math.sin(turn * Math.PI * 2)
      positions.push(a[0] * cos, a[0] * sin, a[1], b[0] * cos, b[0] * sin, b[1])
      normals.push(nr * cos, nr * sin, nz, nr * cos, nr * sin, nz)
      uvs.push(uAt(turn, segment), 0, uAt(turn, segment), 1)
      if (i < SEGMENTS) {
        const k = base + i * 2
        indices.push(k, k + 2, k + 1, k + 2, k + 3, k + 1)
      }
    }
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(indices)
  return geometry
}

// Counter-clockwise in (radius, z), so normals point out of the metal
const ringBody = (inner: number, outer: number) => {
  const h = DEPTH / 2
  const corners: Point[] = [
    [inner + BEVEL, -h],
    [outer - BEVEL, -h],
    [outer, -h + BEVEL],
    [outer, h - BEVEL],
    [outer - BEVEL, h],
    [inner + BEVEL, h],
    [inner, h - BEVEL],
    [inner, -h + BEVEL]
  ]
  return revolve(
    corners.map((corner, i): [Point, Point] => [corner, corners[(i + 1) % corners.length]]),
    // Each side shows another part of the worn strip
    (turn, segment) => turn + segment * 0.23 + outer * 3
  )
}

const LIFT = 0.002

const ringFaces = (inner: number, outer: number) => {
  const h = DEPTH / 2
  const pad = BEVEL * 1.3
  return [
    revolve([[[inner + pad, h + LIFT], [outer - pad, h + LIFT]]], (turn) => 1.25 - turn),
    revolve([[[inner + pad, -h - LIFT], [outer - pad, -h - LIFT]]], (turn) => turn),
    revolve([[[outer + LIFT, h - pad], [outer + LIFT, -h + pad]]], (turn) => 1.25 - turn)
  ]
}

// A strip that wraps once round a ring: the owner repeated, over a scale.
const engravingTexture = (text: string, ringIndex: number, font: string, anisotropy: number) => {
  const { inner, outer } = RINGS[ringIndex]
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = Math.round((4096 * (outer - inner)) / (Math.PI * (outer + inner)))
  const context = canvas.getContext('2d')
  if (context) {
    const { width, height } = canvas
    context.fillStyle = '#000'
    context.fillRect(0, 0, width, height)
    context.fillStyle = '#fff'
    context.font = `500 ${Math.round(height * 0.44)}px ${font}`
    context.textBaseline = 'middle'
    const phrase = `${text}   `
    const measured = context.measureText(phrase).width
    const copies = Math.max(1, Math.round(width / measured))
    for (let i = 0; i < copies; i++) context.fillText(phrase, (i * width) / copies, height * 0.42)
    const ticks = 180
    for (let i = 0; i < ticks; i++) {
      const tall = i % 5 === 0
      context.fillRect((i * width) / ticks, height * (tall ? 0.8 : 0.88), 3, height * (tall ? 0.2 : 0.12))
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.wrapS = RepeatWrapping
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = anisotropy
  return texture
}

// Theme tokens are oklch(); a 1px canvas turns any CSS colour into sRGB bytes.
const readColor = (token: string) => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return new Color(1, 0.4, 0.1)
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  return new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace)
}

interface Studio {
  walls: Color
  panels: [position: Vector3, width: number, height: number, color: Color][]
}

// What the metal reflects. On dark: a black room with a few warm softboxes.
const NIGHT: Studio = {
  walls: new Color(0.012, 0.01, 0.009),
  panels: [
    [new Vector3(-4, 5, 4), 5, 1.6, new Color(9, 8.2, 7.4)],
    [new Vector3(6, 1.5, 2), 1, 7, new Color(6, 4.6, 3.6)],
    [new Vector3(-6, -2, -1), 1.2, 6, new Color(4, 1.5, 0.5)],
    [new Vector3(0, -6, 3), 7, 1, new Color(2.4, 0.9, 0.3)],
    [new Vector3(1, 3, -7), 6, 1, new Color(5, 4.6, 4.2)],
    // Dim and wide, behind the viewer: keeps faces turned to the front off black
    [new Vector3(2, 2, 8), 9, 5, new Color(0.62, 0.5, 0.42)]
  ]
}

// On paper: a workshop by daylight. Bright windows against dark corners, since
// it is the contrast in what it reflects that makes steel look like steel.
const DAY: Studio = {
  walls: new Color(0.66, 0.65, 0.64),
  panels: [
    [new Vector3(-4, 5, 4), 6, 3, new Color(4.6, 4.5, 4.4)],
    [new Vector3(6, 1.5, 2), 1.4, 7, new Color(2.4, 2.35, 2.3)],
    [new Vector3(1, 3, -7), 6, 1.4, new Color(2.6, 2.55, 2.5)],
    [new Vector3(-3, 4, 8), 5, 5, new Color(3, 2.95, 2.9)],
    [new Vector3(5, -1, 8), 4, 8, new Color(1.9, 1.85, 1.8)],
    [new Vector3(1.5, 0.5, 9), 2, 9, new Color(0.06, 0.055, 0.05)],
    [new Vector3(-6, -1, 1), 1.6, 6, new Color(0.13, 0.125, 0.12)],
    [new Vector3(3, -6, 2), 7, 1.8, new Color(0.16, 0.15, 0.145)],
    [new Vector3(5, 4, -3), 2, 3, new Color(0.18, 0.175, 0.17)]
  ]
}

const buildStudio = (renderer: WebGLRenderer, { walls, panels }: Studio) => {
  const room = new Scene()
  room.background = walls
  const plane = new PlaneGeometry(1, 1)
  const materials = panels.map(([position, width, height, color]) => {
    const material = new MeshBasicMaterial({ color, side: DoubleSide })
    const panel = new Mesh(plane, material)
    panel.position.copy(position)
    panel.scale.set(width, height, 1)
    panel.lookAt(0, 0, 0)
    room.add(panel)
    return material
  })
  const generator = new PMREMGenerator(renderer)
  const target = generator.fromScene(room, 0.02)
  generator.dispose()
  plane.dispose()
  materials.forEach((material) => material.dispose())
  return target
}

const premultiplied = {
  transparent: true,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor
} as const

const damp = (from: number, to: number, rate: number, dt: number) => lerp(from, to, 1 - Math.exp(-rate * dt))

/**
 * Starts the vault on `canvas` and returns a stop function. `onFail` runs when
 * the browser cannot draw it, or draws it too slowly to be worth it; the page
 * then keeps its drawn figures.
 */
export const startVault = (canvas: HTMLCanvasElement, onFail: () => void): (() => void) => {
  const compact = window.innerWidth < 768
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  renderer.setClearColor(0x000000, 0)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 10, 10000)
  // Built the first time a theme is shown, then kept
  const studios = new Map<Studio, ReturnType<typeof buildStudio>>()
  const studioFor = (studio: Studio) => {
    const built = studios.get(studio) ?? buildStudio(renderer, studio)
    studios.set(studio, built)
    return built.texture
  }

  const vault = new Group()
  scene.add(vault)

  const ember = new Color()
  const etch = new Color()
  const crust = new Color()
  const glow = { value: 1 }
  const time = { value: 0 }
  const heat = { value: 0 }

  const metal = new MeshStandardMaterial({ color: 0x4a413b, metalness: 1, roughness: 0.3 })
  // Used steel for the light theme, painted the first time it is needed
  let worn: { material: MeshPhysicalMaterial; dispose: () => void } | null = null
  const wornSteel = () => {
    if (!worn) {
      const wear = paintWear()
      const material = new MeshPhysicalMaterial({ ...wear, metalness: 1, roughness: 1, bumpScale: 0.7, anisotropy: 0.6 })
      worn = {
        material,
        dispose: () => {
          material.dispose()
          Object.values(wear).forEach((texture) => texture.dispose())
        }
      }
    }
    return worn.material
  }
  const monoFont =
    getComputedStyle(document.documentElement).getPropertyValue('--mono-family').trim() || 'ui-monospace, monospace'
  const textures = new Map<string, CanvasTexture>()
  const textureFor = (owner: string, ring: number) => {
    const key = `${ring}:${owner}`
    let texture = textures.get(key)
    if (!texture) {
      texture = engravingTexture(owner, ring, monoFont, renderer.capabilities.getMaxAnisotropy())
      textures.set(key, texture)
    }
    return texture
  }

  const rings = RINGS.map(({ inner, outer }) => {
    const group = new Group()
    const body = new Mesh<BufferGeometry, MeshStandardMaterial>(ringBody(inner, outer), metal)
    const engraving = new ShaderMaterial({
      side: DoubleSide,
      ...premultiplied,
      vertexShader: engravingVertex,
      fragmentShader: engravingFragment,
      uniforms: {
        uMap: { value: null },
        uFill: { value: 0 },
        uClaim: { value: 1 },
        uHover: { value: 0 },
        uGlow: glow,
        uEmber: { value: ember },
        uEtch: { value: etch }
      }
    })
    const faces = ringFaces(inner, outer).map((geometry) => new Mesh(geometry, engraving))
    group.add(body, ...faces)
    vault.add(group)
    return { group, body, faces, engraving, approval: 0, hover: 0 }
  })

  const coreMaterial = new ShaderMaterial({
    vertexShader: coreVertex,
    fragmentShader: coreFragment,
    uniforms: { uTime: time, uHeat: heat, uEmber: { value: ember }, uCrust: { value: crust } }
  })
  const core = new Mesh(new IcosahedronGeometry(CORE_RADIUS, compact ? 16 : 28), coreMaterial)
  vault.add(core)

  const haloMaterial = new ShaderMaterial({
    ...premultiplied,
    // Drawn first and without depth: light behind the rings, never a disc that
    // cuts through them. Non-transparent materials are drawn before the others.
    transparent: false,
    depthTest: false,
    side: DoubleSide,
    vertexShader: haloVertex,
    fragmentShader: haloFragment,
    uniforms: { uHeat: heat, uWave: { value: 0 }, uGlow: glow, uEmber: { value: ember } }
  })
  const haloGeometry = new PlaneGeometry(4.4, 4.4)
  const halo = new Mesh(haloGeometry, haloMaterial)
  halo.renderOrder = -1
  vault.add(halo)

  const count = compact ? 2600 : 6500
  const sparks = compact ? 60 : 170
  const seeds = new Float32Array((count + sparks) * 4).map(() => Math.random())
  const kinds = new Float32Array(count + sparks).map((_, i) => (i < count ? 0 : 1))
  const emberGeometry = new BufferGeometry()
  emberGeometry.setAttribute('position', new BufferAttribute(new Float32Array((count + sparks) * 3), 3))
  emberGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 4))
  emberGeometry.setAttribute('aKind', new BufferAttribute(kinds, 1))
  const trail = Array.from({ length: TRAIL }, () => new Vector4())
  const emberUniforms = {
    uTrail: { value: trail },
    uSpin: { value: new Matrix3() },
    uView: { value: new Vector2() },
    uPointer: { value: new Vector2(-9999, -9999) },
    uPointerFlow: { value: new Vector2() },
    uShock: { value: new Vector3() },
    uShockAge: { value: 9 },
    uTime: time,
    uHeat: heat,
    uLeave: { value: 0 },
    uForm: { value: 0 },
    uExplode: { value: 0 },
    uScroll: { value: 0 },
    uPixel: { value: 1 },
    uDistance: { value: 1 },
    uEmber: { value: ember },
    uGlow: glow
  }
  const emberMaterial = new ShaderMaterial({
    ...premultiplied,
    vertexShader: emberVertex,
    fragmentShader: emberFragment,
    uniforms: emberUniforms
  })
  const embers = new Points(emberGeometry, emberMaterial)
  embers.frustumCulled = false
  embers.renderOrder = 2
  scene.add(embers)

  const coreLight = new PointLight(0xffffff, 0, 0, 0)
  const cursorLight = new PointLight(0xffffff, 0, 0, 0)
  scene.add(coreLight, cursorLight)

  const applyTheme = () => {
    const light = document.documentElement.classList.contains('light')
    ember.copy(readColor('--primary'))
    etch.copy(readColor(light ? '--foreground' : '--muted-foreground'))
    glow.value = light ? 0 : 1
    rings.forEach(({ body }) => {
      body.material = light ? wornSteel() : metal
    })
    scene.environment = studioFor(light ? DAY : NIGHT)
    if (light) crust.setRGB(0.1, 0.092, 0.088)
    else crust.setRGB(0.022, 0.014, 0.011)
    coreLight.color.copy(ember)
    cursorLight.color.set(0xffe2c8)
  }
  applyTheme()
  const themeObserver = new MutationObserver(applyTheme)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

  let width = 0
  let height = 0
  let pixelRatio = Math.min(window.devicePixelRatio || 1, compact ? 1.75 : 2)
  const resize = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height) return
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    // One world unit is one CSS pixel at z = 0
    const distance = height / 2 / Math.tan((FOV * Math.PI) / 360)
    camera.aspect = width / height
    camera.position.z = distance
    camera.near = distance * 0.04
    camera.far = distance * 4
    camera.updateProjectionMatrix()
    emberUniforms.uView.value.set(width, height)
    emberUniforms.uPixel.value = pixelRatio
    emberUniforms.uDistance.value = distance
  }
  resize()

  const pointer = { x: 0, y: 0, seen: false, flowX: 0, flowY: 0, tiltX: 0, tiltY: 0 }
  const turn = { x: 0, y: 0, vx: 0, vy: 0 }
  let highlighted = -1
  let lastActive = performance.now()
  let shockAt = -1e9
  const wake = () => {
    lastActive = performance.now()
  }

  const onPointer = (event: PointerEvent) => {
    wake()
    if (pointer.seen) {
      pointer.flowX += event.clientX - pointer.x
      pointer.flowY -= event.clientY - pointer.y
    }
    pointer.x = event.clientX
    pointer.y = event.clientY
    pointer.seen = true
  }
  const strike = (x: number, y: number) => {
    wake()
    shockAt = performance.now()
    emberUniforms.uShock.value.set(x - width / 2, height / 2 - y, 1)
  }
  const onPress = (event: PointerEvent) => {
    pointer.seen = false
    onPointer(event)
    strike(event.clientX, event.clientY)
  }
  window.addEventListener('pointermove', onPointer, { passive: true })
  window.addEventListener('pointerdown', onPress, { passive: true })
  window.addEventListener('scroll', wake, { passive: true })
  window.addEventListener('resize', resize)

  const caster = new Raycaster()
  const api: VaultScene = {
    pick: (x, y) => {
      caster.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera)
      const hit = caster.intersectObjects(
        rings.map((ring) => ring.body),
        false
      )[0]
      return hit ? rings.findIndex((ring) => ring.body === hit.object) : -1
    },
    highlight: (ring) => {
      highlighted = ring
      wake()
    },
    spin: (dx, dy) => {
      wake()
      turn.vx = dy * 0.4
      turn.vy = dx * 0.4
      turn.x += dy * 0.007
      turn.y += dx * 0.007
    },
    strike
  }

  // Reads the page: which stages the vault is between and how it should look.
  const read = (dt: number) => {
    const seats = [...allStages()]
      .map((stage) => ({ stage, rect: stage.element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0)
      .map(({ stage, rect }) => ({
        stage,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        size: Math.min(rect.width, rect.height) * 0.46
      }))
      .sort((a, b) => a.y - b.y)
    const looks = new Map<Stage, VaultLook>(seats.map(({ stage }) => [stage, stage.look(dt)]))
    const leg = legAt(seats, window.innerHeight / 2)
    if (!leg) return null
    const from = seats[leg.from]
    const to = seats[leg.to]
    const look = mixLooks(looks.get(from.stage) ?? IDLE_LOOK, looks.get(to.stage) ?? IDLE_LOOK, leg.t)
    const owners = (leg.t < 0.5 ? from : to).stage.owners
    // Names are wiped and engraved again on the way when the owners change
    const rename = from.stage.owners.join() === to.stage.owners.join() ? 1 : ramp(0.1, 0.9, Math.abs(leg.t * 2 - 1))
    return {
      x: lerp(from.x, to.x, leg.t),
      y: lerp(from.y, to.y, leg.t),
      size: lerp(from.size, to.size, leg.t),
      crossing: 4 * leg.t * (1 - leg.t),
      owners,
      rename,
      look
    }
  }

  const free = new Quaternion()
  const aligned = new Quaternion()
  const spinMatrix = new Matrix4()
  const euler = new Euler()
  let started = false
  let explode = 0

  const draw = (dt: number, now: number) => {
    const seat = read(dt)
    if (!seat || !width) return
    time.value += dt
    const { look } = seat
    const cycle = look.cycle % 2
    const leave = cycle <= 1 ? cycle : 0
    const form = cycle > 1 ? cycle - 1 : 0
    explode = started ? damp(explode, look.explode, 9, dt) : look.explode

    // Pointer tilt and leftover spin from a drag, which eases back to rest
    const reach = pointer.seen ? 1 : 0
    pointer.tiltY = damp(pointer.tiltY, ((pointer.x - seat.x) / width) * 0.7 * reach, 4, dt)
    pointer.tiltX = damp(pointer.tiltX, ((pointer.y - seat.y) / height) * 0.5 * reach, 4, dt)
    turn.vx = damp(turn.vx, 0, 2.4, dt)
    turn.vy = damp(turn.vy, 0, 2.4, dt)
    turn.x = damp(turn.x + turn.vx * dt * 0.35, 0, 0.7, dt)
    turn.y = damp(turn.y + turn.vy * dt * 0.35, 0, 0.7, dt)

    const x = seat.x - width / 2
    const y = height / 2 - seat.y
    vault.position.set(x, y, 0)
    vault.scale.setScalar(seat.size * lerp(1, 0.86, explode))
    // Turned towards the nearer edge of the page, so the payment leaves on the
    // side without text. The sidebar shifts the middle from `lg` up.
    const middle = width / 2 + (width >= 1024 ? 128 : 0)
    const side = Math.min(1, Math.max(-1, (seat.x - middle) / (width * 0.12)))
    euler.set(
      0.3 + pointer.tiltX + turn.x + Math.sin(time.value * 0.31) * 0.05 + explode * 0.12,
      lerp(side * 0.34, 1.06, explode) +
        pointer.tiltY +
        turn.y +
        Math.sin(time.value * 0.23) * 0.09 +
        seat.crossing * 1.2,
      0
    )
    vault.quaternion.setFromEuler(euler)
    vault.updateMatrixWorld()

    let agreed = 0
    rings.forEach((ring, i) => {
      ring.approval = started ? damp(ring.approval, look.approvals[i], 7, dt) : look.approvals[i]
      ring.hover = damp(ring.hover, highlighted === i ? 1 : 0, 12, dt)
      agreed += ring.approval
      const rest = RESTING[i]
      const sway = Math.sin(time.value * (0.5 + i * 0.13) + i * 2) * 0.16
      free.setFromAxisAngle(rest.axis, rest.angle + sway)
      const flat = Math.max(ramp(0, 1, ring.approval), look.open, ramp(0, 1, explode))
      ring.group.quaternion.slerpQuaternions(free, aligned, flat)
      ring.group.rotateZ(time.value * (0.1 + i * 0.05) * (i % 2 ? -1 : 1))
      ring.group.position.z = (i - 1) * -0.72 * explode
      const { uniforms } = ring.engraving
      uniforms.uMap.value = textureFor(seat.owners[i], i)
      uniforms.uFill.value = ring.approval * seat.rename
      uniforms.uClaim.value = look.claims[i] * seat.rename
      uniforms.uHover.value = ring.hover
    })

    // Two approvals are enough to melt the core right through
    const charge = clamp01(agreed / 2)
    const beat = 0.5 + 0.5 * Math.sin(time.value * 1.7)
    heat.value = clamp01(0.2 + 0.08 * beat + charge * charge * 0.72) * (1 - 0.6 * ramp(0.3, 1, leave))
    const body = form > 0 ? lerp(0.34, 1, ramp(0, 0.9, form)) : lerp(1, 0.34, ramp(0.02, 0.4, leave))
    core.scale.setScalar(body)
    // The light faces the viewer, the departing wave lies in the plane of the rings
    halo.quaternion.copy(vault.quaternion).invert().slerp(aligned, ramp(0, 0.04, leave) * (1 - ramp(0.5, 0.9, leave)))
    haloMaterial.uniforms.uWave.value = leave > 0 ? clamp01(leave / 0.45) % 1 : 0
    coreLight.position.set(x, y, 0)
    coreLight.intensity = (0.6 + heat.value * 3.4) * lerp(0.45, 1, glow.value)
    cursorLight.position.set(pointer.x - width / 2, height / 2 - pointer.y, seat.size * 1.4)
    cursorLight.intensity = damp(cursorLight.intensity, reach * 1.3, 3, dt)

    // The trail is a chain: each link follows the one before it
    if (!started) trail.forEach((link) => link.set(x, y, 0, seat.size))
    trail[0].set(x, y, 0, seat.size)
    const follow = 1 - Math.exp(-dt * 42)
    for (let i = 1; i < TRAIL; i++) trail[i].lerp(trail[i - 1], follow)

    spinMatrix.makeRotationFromQuaternion(vault.quaternion)
    emberUniforms.uSpin.value.setFromMatrix4(spinMatrix)
    emberUniforms.uLeave.value = leave
    emberUniforms.uForm.value = form
    emberUniforms.uExplode.value = explode
    emberUniforms.uScroll.value = window.scrollY
    emberUniforms.uShockAge.value = Math.min(9, (now - shockAt) / 1000)
    emberUniforms.uPointer.value.set(pointer.x - width / 2, height / 2 - pointer.y)
    const flow = emberUniforms.uPointerFlow.value
    flow.set(damp(flow.x, pointer.flowX, 14, dt), damp(flow.y, pointer.flowY, 14, dt)).clampLength(0, 60)
    pointer.flowX = damp(pointer.flowX, 0, 9, dt)
    pointer.flowY = damp(pointer.flowY, 0, 9, dt)

    // Quieter while it passes behind text
    canvas.style.opacity = String(1 - seat.crossing * (width < 1024 ? 0.72 : 0.4))
    renderer.render(scene, camera)
    started = true
  }

  let frame = 0
  let last = 0
  let stopped = false
  let slow = 0
  const tick = (now: number) => {
    if (stopped) return
    frame = requestAnimationFrame(tick)
    const elapsed = now - last
    const idle = now - lastActive > IDLE_AFTER_MS
    if (idle && elapsed < 30) return
    last = now
    draw(Math.min(elapsed, 50) / 1000, now)

    // Trade sharpness for speed first; give up only if that is not enough
    if (idle || elapsed > 400) return
    slow = clamp01(slow + (elapsed > 26 ? 0.02 : -0.02))
    if (slow < 1) return
    slow = 0
    if (pixelRatio > 1) {
      pixelRatio = Math.max(1, pixelRatio - 0.5)
      resize()
    } else if (elapsed > 45) {
      stop()
      onFail()
    }
  }

  const onVisibility = () => {
    cancelAnimationFrame(frame)
    if (document.hidden || stopped) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  const onLost = (event: Event) => {
    event.preventDefault()
    stop()
    onFail()
  }
  canvas.addEventListener('webglcontextlost', onLost)

  function stop() {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(frame)
    setScene(null)
    canvas.style.opacity = '0'
    themeObserver.disconnect()
    document.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onLost)
    window.removeEventListener('pointermove', onPointer)
    window.removeEventListener('pointerdown', onPress)
    window.removeEventListener('scroll', wake)
    window.removeEventListener('resize', resize)
    rings.forEach(({ body, faces, engraving }) => {
      body.geometry.dispose()
      faces.forEach((face) => face.geometry.dispose())
      engraving.dispose()
    })
    textures.forEach((texture) => texture.dispose())
    ;[core.geometry, haloGeometry, emberGeometry].forEach((geometry) => geometry.dispose())
    ;[metal, coreMaterial, haloMaterial, emberMaterial].forEach((material) => material.dispose())
    worn?.dispose()
    studios.forEach((built) => built.dispose())
    renderer.dispose()
  }

  // Compile off the main path, then hand over from the drawn figure
  void Promise.all([renderer.compileAsync(scene, camera), document.fonts.ready])
    .then(() => {
      if (stopped) return
      last = performance.now()
      draw(0.016, last)
      setScene(api)
      document.addEventListener('visibilitychange', onVisibility)
      if (!document.hidden) frame = requestAnimationFrame(tick)
    })
    .catch(() => {
      stop()
      onFail()
    })

  return stop
}
