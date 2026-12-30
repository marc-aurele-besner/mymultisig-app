// All of these write premultiplied colour. `uGlow` is 1 on the dark theme,
// where light adds to the page, and 0 on paper, where it has to cover it.

const OUTPUT = /* glsl */ `
  vec4 lay(vec3 color, float alpha, float glow) {
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
    return vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - glow));
  }
`

const NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
`

// Engraving: the owner's name runs round the ring, and an approval writes over
// it in ember with a hot leading edge.
export const engravingVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const engravingFragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uFill, uClaim, uHover, uGlow, uRepeat;
  uniform vec3 uEmber, uEtch;
  varying vec2 vUv;
  ${OUTPUT}
  void main() {
    float mark = texture2D(uMap, vec2(vUv.x * uRepeat, vUv.y)).r;
    float along = fract(vUv.x);
    float claimed = smoothstep(along - 0.02, along + 0.02, uClaim * 1.04 - 0.02);
    float written = smoothstep(along - 0.004, along + 0.004, uFill * 1.02 - 0.01);
    float tip = exp(-abs(along - uFill) * 60.0) * step(0.002, uFill) * step(uFill, 0.995);
    vec3 cold = mix(uEtch, uEmber, uHover * 0.8);
    vec3 hot = uEmber * 1.5 + vec3(1.0, 0.75, 0.45) * tip * uGlow;
    vec3 color = mix(cold, hot, max(written, tip));
    float alpha = mark * claimed * mix(0.85 - 0.35 * uGlow + 0.4 * uHover, 1.0, written);
    alpha = clamp(alpha + tip * 0.6 + written * 0.06, 0.0, 1.0);
    gl_FragColor = lay(color, alpha, uGlow * written * 0.6);
  }
`

// The floor of the carving: dark until the owner approves, then ember runs
// round it and stays molten.
export const inlayFragment = /* glsl */ `
  uniform float uFill, uHover, uGlow, uTime;
  uniform vec3 uEmber;
  varying vec2 vUv;
  ${NOISE}
  ${OUTPUT}
  void main() {
    float along = fract(vUv.x);
    float written = smoothstep(along - 0.006, along + 0.006, uFill * 1.02 - 0.01);
    float tip = exp(-abs(along - uFill) * 40.0) * step(0.002, uFill) * step(uFill, 0.995);
    float angle = along * 6.2831853;
    float flow = noise(vec3(cos(angle) * 9.0, sin(angle) * 9.0, vUv.y * 1.5 + uTime * 0.35));
    float heat = clamp(flow * 0.75 + tip, 0.0, 1.0);
    vec3 color = mix(uEmber * 0.75, vec3(1.0, 0.62, 0.24), heat * heat);
    gl_FragColor = lay(color, clamp(max(written, tip) + uHover * 0.35, 0.0, 1.0), uGlow * 0.3);
  }
`

// Core: a dark crust over something molten. Heat opens the cracks.
export const coreVertex = /* glsl */ `
  uniform float uTime, uHeat;
  varying vec3 vPos, vNormal2, vView;
  ${NOISE}
  void main() {
    vPos = position;
    float swell = noise(normalize(position) * 2.6 + uTime * 0.35) - 0.5;
    vec3 p = position * (1.0 + swell * (0.1 + 0.14 * uHeat));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNormal2 = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`

export const coreFragment = /* glsl */ `
  uniform float uTime, uHeat;
  uniform vec3 uEmber, uCrust;
  varying vec3 vPos, vNormal2, vView;
  ${NOISE}
  void main() {
    vec3 p = normalize(vPos) * 3.2;
    float drift = uTime * 0.12;
    float warp = noise(p * 1.3 + drift);
    float a = noise(p + warp * 1.6 + drift);
    float b = noise(p * 2.7 - warp * 1.2 - drift * 1.4);
    float crack = 1.0 - abs(a * 0.68 + b * 0.32 - 0.5) * 2.0;
    float open = mix(0.86, 0.5, uHeat);
    float melt = smoothstep(open, 1.0, crack);
    float rim = pow(1.0 - max(dot(normalize(vNormal2), normalize(vView)), 0.0), 2.4);
    vec3 crust = uCrust + uEmber * 0.05 * b;
    vec3 fire = mix(uEmber * 0.9, vec3(1.0, 0.72, 0.36), smoothstep(0.55, 1.0, melt * (0.55 + 0.4 * uHeat)));
    vec3 color = mix(crust, fire * (1.0 + 0.2 * uHeat), melt);
    color += uEmber * rim * (0.35 + 0.9 * uHeat);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`

// A flat disc with two jobs: the soft light around the core, and the ring that
// runs outwards when the payment leaves.
export const haloVertex = engravingVertex

export const haloFragment = /* glsl */ `
  uniform float uHeat, uWave, uGlow;
  uniform vec3 uEmber;
  varying vec2 vUv;
  ${OUTPUT}
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float fall = max(0.0, 1.0 - d);
    float light = pow(fall, 3.2) * mix(0.22, 0.62, uHeat) * mix(0.45, 1.0, uGlow);
    float front = 0.12 + uWave * 0.85;
    float wave = exp(-pow((d - front) * 22.0, 2.0)) * (1.0 - uWave) * step(0.001, uWave);
    float alpha = clamp(light + wave * 0.7 * smoothstep(0.0, 0.1, fall), 0.0, 1.0);
    gl_FragColor = lay(uEmber, alpha, uGlow);
  }
`

export const TRAIL = 16

// Embers hold no state on the CPU: each one works out where it is from its
// seeds. `uTrail` is the vault's recent path, so they stream behind it.
export const emberVertex = /* glsl */ `
  attribute vec4 aSeed;
  attribute float aKind;
  uniform vec4 uTrail[${TRAIL}];
  uniform mat3 uSpin;
  uniform vec2 uView, uPointer, uPointerFlow;
  uniform vec3 uShock;
  uniform float uTime, uLeave, uForm, uExplode, uHeat, uShockAge, uScroll, uPixel, uDistance;
  varying float vAlpha, vHot;
  const float TAU = 6.2831853;

  void main() {
    vec3 world;
    float size;
    vHot = 0.0;

    if (aKind > 0.5) {
      // Sparks that drift up the whole window, nearer ones faster
      float depth = 0.3 + aSeed.w * 0.9;
      float y = fract(aSeed.y + uTime * 0.012 * depth + uScroll * depth * 0.00035);
      float sway = sin(uTime * 0.3 + aSeed.z * TAU) * 18.0;
      world = vec3((aSeed.x - 0.5) * uView.x + sway, (y - 0.5) * uView.y * 1.1, 0.0);
      size = 1.0 + depth * 1.6;
      vAlpha = 0.34 * depth * sin(y * 3.1416) * (0.55 + 0.45 * sin(uTime * (0.6 + aSeed.z) + aSeed.x * 40.0));
    } else {
      // Caught inside the rings, circling the core
      float r = mix(0.36, 1.12, pow(aSeed.x, 0.85)) * (1.0 + uExplode * 0.35);
      float angle = aSeed.y * TAU + uTime * (0.22 + 0.5 * uHeat) / (r + 0.12);
      float tilt = (aSeed.z - 0.5) * 2.4;
      vec3 orbit = vec3(cos(angle) * r, sin(angle) * r * cos(tilt), sin(angle) * r * sin(tilt));
      orbit += 0.05 * sin(uTime * 0.7 + aSeed.yzx * 30.0);

      // Payment: drawn to the axis, then out through the aligned rings
      float p = clamp(uLeave * 1.7 - aSeed.w * 0.7, 0.0, 1.0);
      float out1 = p * p * (3.0 - 2.0 * p);
      float twist = angle + out1 * 7.0;
      float wide = mix(0.16, 1.5, smoothstep(0.3, 1.0, p)) * (0.25 + 0.75 * aSeed.x);
      vec3 jet = vec3(cos(twist) * wide, sin(twist) * wide, p * p * 6.5);
      vec3 local = mix(orbit, jet, smoothstep(0.0, 0.32, p));
      // A new payload grows from the core
      local *= mix(1.0, smoothstep(aSeed.w * 0.5, aSeed.w * 0.5 + 0.5, uForm), step(0.0001, uForm));

      float lag = aSeed.w * aSeed.w * float(${TRAIL - 1});
      int i = int(floor(lag));
      vec4 seat = mix(uTrail[i], uTrail[min(i + 1, ${TRAIL - 1})], fract(lag));
      world = seat.xyz + uSpin * local * seat.w;
      world.y -= p * p * p * seat.w * 1.4;

      size = mix(1.1, 3.1, aSeed.z * aSeed.z) * (0.75 + seat.w / 420.0) * (1.0 + p * 0.9);
      vHot = clamp(p * 1.6 * (1.0 - p) + uHeat * 0.35 * (1.0 - aSeed.x), 0.0, 1.0);
      vAlpha = (0.4 + 0.5 * uHeat) * (0.6 + 0.4 * sin(uTime * 2.0 + aSeed.x * 50.0));
      vAlpha = mix(vAlpha, 1.0, smoothstep(0.0, 0.2, p)) * (1.0 - smoothstep(0.62, 1.0, p));
      if (uForm > 0.0) vAlpha *= smoothstep(aSeed.w * 0.5, aSeed.w * 0.5 + 0.4, uForm);
    }

    // The cursor parts them and drags them along
    vec2 away = world.xy - uPointer;
    float near = exp(-dot(away, away) / 9000.0);
    float push = min(length(uPointerFlow), 60.0);
    world.xy += (normalize(away + 0.001) * push * 0.9 + uPointerFlow * 0.7) * near * (0.4 + aSeed.z);

    // A press sends a ring through them
    vec2 fromShock = world.xy - uShock.xy;
    float dist = length(fromShock);
    float front = uShockAge * 760.0;
    float hit = exp(-pow((dist - front) / 55.0, 2.0)) * max(0.0, 1.0 - uShockAge / 1.1) * uShock.z;
    world.xy += fromShock / max(dist, 1.0) * hit * 34.0;
    vHot = max(vHot, hit * 0.8);

    vec4 mv = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * uPixel * uDistance / max(-mv.z, 1.0), 1.0, 26.0 * uPixel);
  }
`

export const emberFragment = /* glsl */ `
  uniform vec3 uEmber;
  uniform float uGlow;
  varying float vAlpha, vHot;
  ${OUTPUT}
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float dot1 = smoothstep(1.0, 0.25, d);
    vec3 color = mix(uEmber, vec3(1.0, 0.7, 0.35), vHot * uGlow);
    gl_FragColor = lay(color, dot1 * vAlpha * mix(0.8, 1.0, uGlow), uGlow);
  }
`
