/* The little stories around the 3D hotel, all drawn in code (no models):
   - the Enev bus brings the group to the door while the hotel is built,
   - fireworks over the roof once everyone has a bed,
   - the weather of the stay's season (snow, sun, autumn leaves; spring is
     just a fresher light).
   Plain three.js; HotelScene owns them and calls update() every frame. */
import * as THREE from 'three'
import { mergeByMaterial } from './merge.js'

const NAVY = 0x1b2a47
const GOLD = 0xd2ab67
const clamp01 = (v) => Math.min(1, Math.max(0, v))

/* Still scenery is merged into one mesh per material before it is shown. */
function bake(group, parent) {
  const merged = mergeByMaterial(group)
  group.traverse((o) => o.geometry?.dispose())
  parent.add(merged)
  return merged
}
const easeOut = (p) => 1 - (1 - p) ** 3

/* A soft round dot, for every particle. */
let dotTexture = null
function dot() {
  if (dotTexture) return dotTexture
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.45, 'rgba(255,255,255,0.85)')
  r.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  dotTexture = new THREE.CanvasTexture(c)
  return dotTexture
}

function points(count, size) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  const material = new THREE.PointsMaterial({
    size, map: dot(), transparent: true, depthWrite: false, vertexColors: true, sizeAttenuation: false,
  })
  const p = new THREE.Points(geometry, material)
  p.frustumCulled = false
  return p
}

/* ---- The Enev bus: a white touring coach in the company's navy and gold ---- */

function logoTexture() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 160
  const g = c.getContext('2d')
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = 'bold 92px Georgia, "Times New Roman", serif'
  g.fillStyle = '#1b2a47'
  g.fillText('E N E V', 430, 84)
  g.font = '600 46px Georgia, "Times New Roman", serif'
  g.fillStyle = '#b8893e'
  g.fillText('G R O U P', 790, 92)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/* The side of the coach, front to the right: low nose, tall windscreen,
   rounded roof edges. Extruded across the width of the bus. */
function coachShape(L, H) {
  const s = new THREE.Shape()
  const r = 0.22
  s.moveTo(0, 0)
  s.lineTo(L - 0.12, 0)
  s.quadraticCurveTo(L, 0, L, 0.12)
  s.lineTo(L, H - 0.5)
  s.quadraticCurveTo(L - 0.02, H - 0.08, L - 0.32, H)  // the windscreen leans back into the roof
  s.lineTo(r, H)
  s.quadraticCurveTo(0, H, 0, H - r)
  s.lineTo(0, 0.1)
  s.quadraticCurveTo(0, 0, 0.1, 0)
  return s
}

export function makeBus() {
  const bus = new THREE.Group()
  const L = 4.6
  const H = 1.5
  const W = 1.5
  const lift = 0.2                                   // the body sits above the road
  const wheelR = 0.29
  const pearl = new THREE.MeshStandardMaterial({ color: 0xf6f3ec, roughness: 0.35, metalness: 0.15 })
  const navy = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.4, metalness: 0.25 })
  const gold = new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.3, metalness: 0.7 })
  const glass = new THREE.MeshStandardMaterial({ color: 0x1d2a3a, roughness: 0.08, metalness: 0.6, emissive: 0xffb466, emissiveIntensity: 0.12 })
  const black = new THREE.MeshStandardMaterial({ color: 0x14161b, roughness: 0.75 })
  const rim = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.25, metalness: 0.9 })
  const head = new THREE.MeshBasicMaterial({ color: 0xfff4d6 })
  const tail = new THREE.MeshBasicMaterial({ color: 0xd8432e })
  const logo = new THREE.MeshBasicMaterial({ map: logoTexture(), transparent: true, depthWrite: false })
  const add = (geometry, material, x, y, z, shadow = false) => {
    const m = new THREE.Mesh(geometry, material)
    m.position.set(x - L / 2, y, z)
    m.castShadow = shadow
    bus.add(m)
    return m
  }

  // body
  const bodyGeometry = new THREE.ExtrudeGeometry(coachShape(L, H), {
    depth: W, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 10,
  }).translate(0, 0, -W / 2)
  add(bodyGeometry, pearl, 0, lift, 0, true)

  // navy skirt with a gold line, both sides and the back
  const skirtH = 0.42
  for (const z of [-1, 1]) {
    add(new THREE.BoxGeometry(L - 0.1, skirtH, 0.02), navy, L / 2, lift + skirtH / 2, z * (W / 2 + 0.035))
    add(new THREE.BoxGeometry(L - 0.1, 0.035, 0.022), gold, L / 2, lift + skirtH + 0.03, z * (W / 2 + 0.036))
  }

  // one long band of tinted windows, with slim pillars
  const winBottom = lift + 0.86
  const winTop = lift + H - 0.14
  const winH = winTop - winBottom
  const winFrom = 0.22
  const winTo = L - 0.75
  for (const z of [-1, 1]) {
    const face = z * (W / 2 + 0.036)
    add(new THREE.BoxGeometry(winTo - winFrom, winH, 0.02), glass, (winFrom + winTo) / 2, winBottom + winH / 2, face)
    for (let x = winFrom + 0.62; x < winTo - 0.1; x += 0.62) {
      add(new THREE.BoxGeometry(0.06, winH, 0.024), pearl, x, winBottom + winH / 2, face)
    }
    // the logo between the windows and the skirt
    const plate = add(new THREE.PlaneGeometry(2.5, 0.39), logo, L / 2 - 0.15, lift + skirtH + 0.24, z * (W / 2 + 0.04))
    if (z < 0) plate.rotation.y = Math.PI
  }

  // the door, front right: a dark doorway and two glass leaves that swing out and apart
  const doorH = H - 0.32
  const doorY = lift + doorH / 2 + 0.06
  add(new THREE.BoxGeometry(0.5, doorH, 0.006), black, L - 0.48, doorY, W / 2 + 0.034)
  const doorLeaves = [-1, 1].map((side) => {
    const mesh = add(new THREE.BoxGeometry(0.245, doorH, 0.022), glass, L - 0.48 + side * 0.125, doorY, W / 2 + 0.04)
    return { mesh, closed: mesh.position.clone(), side }
  })

  // windscreen and back window
  const screen = add(new THREE.BoxGeometry(0.02, 0.72, W - 0.12), glass, L + 0.025, lift + H - 0.5, 0)
  screen.rotation.z = 0.16
  add(new THREE.BoxGeometry(0.02, 0.45, W - 0.3), glass, -0.035, lift + H - 0.42, 0)
  // a gold band under the windscreen and the lights
  add(new THREE.BoxGeometry(0.02, 0.05, W - 0.1), gold, L + 0.035, lift + 0.55, 0)
  for (const z of [-1, 1]) {
    add(new THREE.BoxGeometry(0.03, 0.09, 0.3), head, L + 0.035, lift + 0.32, z * (W / 2 - 0.25))
    add(new THREE.BoxGeometry(0.03, 0.2, 0.1), tail, -0.04, lift + 0.4, z * (W / 2 - 0.12))
    // mirrors, reaching forward
    add(new THREE.BoxGeometry(0.22, 0.03, 0.03), black, L + 0.05, lift + H - 0.25, z * (W / 2 + 0.06))
    add(new THREE.BoxGeometry(0.04, 0.26, 0.08), black, L + 0.16, lift + H - 0.38, z * (W / 2 + 0.08))
  }
  // air conditioning on the roof
  add(new THREE.BoxGeometry(1.5, 0.12, W - 0.5), pearl, L * 0.45, lift + H + 0.09, 0, true)

  // wheels with silver rims, partly under the body
  const wheels = []
  const tyre = new THREE.CylinderGeometry(wheelR, wheelR, 0.24, 24).rotateX(Math.PI / 2)
  const hub = new THREE.CylinderGeometry(wheelR * 0.55, wheelR * 0.55, 0.25, 16).rotateX(Math.PI / 2)
  for (const x of [0.85, L - 0.95]) {
    for (const z of [-1, 1]) {
      const wheel = new THREE.Group()
      wheel.add(new THREE.Mesh(tyre, black), new THREE.Mesh(hub, rim))
      wheel.position.set(x - L / 2, wheelR, z * (W / 2 - 0.08))
      bus.add(wheel)
      wheels.push(wheel)
    }
  }

  bus.scale.setScalar(1.3)
  bus.userData = { wheels, doorLeaves, length: L * 1.3, door: new THREE.Vector3(L / 2 - 0.48, 0, W / 2 + 0.2).multiplyScalar(1.3) }
  return bus
}

/* The hotel's front door: a gold frame, a navy canopy and two glass leaves
   that slide apart. */
export class Entrance {
  constructor(parent, { x, z, y, width = 1.4, height = 1.6 }) {
    this.group = new THREE.Group()
    this.group.position.set(x, y, z)
    parent.add(this.group)
    this.width = width
    const gold = new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.3, metalness: 0.75 })
    const navy = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.45, metalness: 0.2 })
    const glass = new THREE.MeshStandardMaterial({
      color: 0xbfd6e6, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.42, depthWrite: false,
    })
    const box = (w, h, d, m, px, py, pz) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
      mesh.position.set(px, py, pz)
      mesh.castShadow = m !== glass
      this.group.add(mesh)
      return mesh
    }
    for (const side of [-1, 1]) box(0.07, height, 0.09, gold, side * (width / 2 + 0.035), height / 2, 0)
    box(width + 0.14, 0.08, 0.09, gold, 0, height + 0.04, 0)
    box(width + 0.7, 0.07, 0.75, navy, 0, height + 0.12, 0.3)           // the canopy
    box(width + 0.74, 0.025, 0.78, gold, 0, height + 0.08, 0.3)
    this.leaves = [-1, 1].map((side) => {
      const leaf = box(width / 2 - 0.01, height - 0.02, 0.03, glass, side * width / 4, height / 2, 0)
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.42, 0.05), gold)
      handle.position.set(-side * (width / 4 - 0.08), 0, 0.03)
      leaf.add(handle)
      return { leaf, side }
    })
    this.k = 0
  }

  /* k: 0 closed .. 1 open */
  set(k) {
    this.k = k
    for (const { leaf, side } of this.leaves) leaf.position.x = side * (this.width / 4 + (this.width / 2 - 0.05) * k)
  }
}

/* A small traveller (with a suitcase), in a coat of a booking colour. */
function traveller(color) {
  const g = new THREE.Group()
  const coat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true })
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8c3a0, roughness: 0.7, transparent: true })
  const bag = new THREE.MeshStandardMaterial({ color: [0x1b2a47, 0x7a4a2c, 0x3f3f46][Math.floor(Math.random() * 3)], roughness: 0.5, transparent: true })
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.36, 4, 10), coat)
  body.position.y = 0.33
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), skin)
  head.position.y = 0.76
  const suitcase = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.22), bag)
  suitcase.position.set(0.24, 0.17, -0.08)
  for (const m of [body, head, suitcase]) { m.castShadow = true; g.add(m) }
  g.userData.materials = [coat, skin, bag]
  g.visible = false
  return g
}

const WALK_SPEED = 1.3
const DRIVE_FROM = 0.3                                   // the drive to the hotel, in seconds of the show
const DRIVE_TIME = 7.5
const ARRIVED = DRIVE_FROM + DRIVE_TIME

/* The road the bus comes on: asphalt with a dashed line, and a paved
   forecourt from it to the hotel's door. */
function makeRoad(parent, { fromX, toX, z, groundY, door }) {
  const group = new THREE.Group()
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x4a4e57, roughness: 0.9 })
  const line = new THREE.MeshStandardMaterial({ color: 0xf3ecdc, roughness: 0.6 })
  const kerb = new THREE.MeshStandardMaterial({ color: 0xd9cfbf, roughness: 0.8 })
  const paving = new THREE.MeshStandardMaterial({ color: 0xe7dcc8, roughness: 0.85 })
  const flat = (w, d, m, x, y, zz) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m)
    mesh.position.set(x, y, zz)
    mesh.receiveShadow = true
    group.add(mesh)
  }
  const length = toX - fromX
  flat(length, 2.8, asphalt, (fromX + toX) / 2, groundY + 0.004, z)
  for (const side of [-1, 1]) flat(length, 0.14, kerb, (fromX + toX) / 2, groundY + 0.006, z + side * 1.47)
  for (let x = fromX + 0.6; x < toX - 0.8; x += 1.6) flat(0.8, 0.07, line, x + 0.4, groundY + 0.007, z)
  // the forecourt: from the road up to the door
  const depth = z - 1.54 - door.curbZ
  if (depth > 0) flat(2.6, depth, paving, door.x, groundY + 0.005, door.curbZ + depth / 2)
  return bake(group, parent)
}

/* Around the street: lawns, trees, low bushes and flower beds, street lamps,
   planters by the door and a bench, in the colours of the stay's season.
   Kept low in front of the road so the bus and the walk stay in view. */
const GREENS = {
  lawn: { winter: 0xf1f3f6, autumn: 0xb9ab72, other: 0xa3bd7f },
  leaves: { winter: [0x3d5a4a, 0x4a6a55], autumn: [0xc8642e, 0xd99a3a, 0xa8432c], other: [0x5f8a4a, 0x6f9a52, 0x4f7a42] },
}

export function makeGrounds(parent, { season, hotelHalf, roadZ, groundY, door, keepClear }) {
  const group = new THREE.Group()
  const pick = (table) => table[season] ?? table.other
  const lawn = new THREE.MeshStandardMaterial({ color: pick(GREENS.lawn), roughness: 0.95 })
  const leafMaterials = pick(GREENS.leaves).map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true }))
  const snow = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true })
  const bark = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.9 })
  const navy = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.45, metalness: 0.3 })
  const gold = new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.3, metalness: 0.7 })
  const glow = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffc070, emissiveIntensity: 1.6 })
  const wood = new THREE.MeshStandardMaterial({ color: 0x9a6b43, roughness: 0.7 })
  const flowerColors = season === 'winter' ? [] : (season === 'autumn' ? [0xd98a2b, 0xb0533f] : [0xf2d7a0, 0xe0634b, 0xf6f0e4, 0xc9a2d6])
  const flowers = flowerColors.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6 }))

  const trunkGeometry = new THREE.CylinderGeometry(0.09, 0.13, 0.9, 7)
  const crownGeometry = new THREE.IcosahedronGeometry(0.75, 0)
  const pineGeometry = new THREE.ConeGeometry(0.62, 1.5, 7)
  const bushGeometry = new THREE.IcosahedronGeometry(0.32, 0)
  const flowerGeometry = new THREE.SphereGeometry(0.07, 6, 5)
  let n = 0
  const put = (geometry, material, x, y, z, { scale = 1, shadow = true, rotate = true } = {}) => {
    const m = new THREE.Mesh(geometry, material)
    m.position.set(x, y, z)
    m.scale.setScalar(scale)
    if (rotate) m.rotation.y = (n++ * 1.7) % (Math.PI * 2)
    m.castShadow = shadow
    m.receiveShadow = true
    group.add(m)
    return m
  }
  const flat = (w, d, x, z, y = groundY + 0.002) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), lawn)
    m.position.set(x, y, z)
    m.receiveShadow = true
    group.add(m)
  }
  const clear = (x) => keepClear.some(([a, b]) => x > a && x < b)

  // lawns: between the hotel and the street, and a strip on the near side
  const backFrom = door.curbZ
  const backTo = roadZ - 1.54
  flat(240, backTo - backFrom, 0, (backFrom + backTo) / 2)
  flat(240, 4, 0, roadZ + 1.54 + 2)

  // trees between the hotel and the street, and along its sides
  const treeZ = (backFrom + backTo) / 2
  const tree = (x, z, size) => {
    put(trunkGeometry, bark, x, groundY + 0.45 * size, z, { scale: size })
    if (season === 'winter') {
      put(pineGeometry, leafMaterials[n % leafMaterials.length], x, groundY + 1.45 * size, z, { scale: size })
      put(pineGeometry, snow, x, groundY + 1.85 * size, z, { scale: size * 0.55 })
    } else {
      put(crownGeometry, leafMaterials[n % leafMaterials.length], x, groundY + 1.35 * size, z, { scale: size })
    }
  }
  for (let x = -hotelHalf - 16; x < hotelHalf + 16; x += 3.1) {
    if (clear(x) || Math.abs(x - door.x) < 2.3) continue
    tree(x, treeZ + ((n % 3) - 1) * 0.35, 0.9 + ((n * 7) % 5) * 0.08)
  }
  // a few bigger trees beside the hotel, behind the street
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) tree(side * (hotelHalf + 2.2 + k * 2.6), door.curbZ - 1.5 - k * 0.9, 1.25)
  }

  // street lamps along the hotel side of the street
  for (let x = -hotelHalf - 18; x < hotelHalf + 18; x += 5.2) {
    if (clear(x)) continue
    const z = roadZ - 1.85
    put(new THREE.CylinderGeometry(0.045, 0.06, 2.1, 8), navy, x, groundY + 1.05, z, { rotate: false })
    put(new THREE.BoxGeometry(0.35, 0.05, 0.05), navy, x, groundY + 2.1, z + 0.15, { rotate: false }).rotation.y = Math.PI / 2
    put(new THREE.SphereGeometry(0.13, 12, 10), glow, x, groundY + 2.0, z + 0.3, { rotate: false, shadow: false })
    put(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 10), gold, x, groundY + 2.12, z + 0.3, { rotate: false })
  }

  // low bushes and flower beds on the near side: nothing tall there
  for (let x = -hotelHalf - 18; x < hotelHalf + 18; x += 2.4) {
    const z = roadZ + 2.3 + ((n % 2) ? 0.5 : 0)
    put(bushGeometry, leafMaterials[n % leafMaterials.length], x, groundY + 0.22, z, { scale: 0.8 + (n % 3) * 0.15 })
    if (flowers.length) {
      for (let f = 0; f < 5; f++) {
        put(flowerGeometry, flowers[(n + f) % flowers.length], x + 0.9 + (f % 3) * 0.22, groundY + 0.08, z + (f > 2 ? 0.2 : -0.1), { shadow: false })
      }
    }
  }

  // planters by the door and a bench facing the street
  for (const side of [-1, 1]) {
    const x = door.x + side * 1.25
    const z = door.z + 0.55
    put(new THREE.BoxGeometry(0.5, 0.45, 0.5), navy, x, door.floorY + 0.225, z, { rotate: false })
    put(new THREE.BoxGeometry(0.54, 0.04, 0.54), gold, x, door.floorY + 0.46, z, { rotate: false })
    if (season === 'winter') put(pineGeometry, leafMaterials[0], x, door.floorY + 0.95, z, { scale: 0.5 })
    else put(bushGeometry, leafMaterials[0], x, door.floorY + 0.68, z, { scale: 0.85 })
  }
  const benchX = door.x + 2.6
  const benchZ = backTo - 0.6
  if (!clear(benchX)) {
    put(new THREE.BoxGeometry(1.3, 0.06, 0.4), wood, benchX, groundY + 0.42, benchZ, { rotate: false })
    put(new THREE.BoxGeometry(1.3, 0.3, 0.05), wood, benchX, groundY + 0.62, benchZ - 0.2, { rotate: false })
    for (const s of [-1, 1]) put(new THREE.BoxGeometry(0.06, 0.42, 0.36), navy, benchX + s * 0.55, groundY + 0.21, benchZ, { rotate: false })
  }

  return bake(group, parent)
}

/* The bus drives in and stops by the lobby; its door opens, the group steps
   out, walks round the front of the bus to the hotel, the hotel's doors slide
   open and they go in. */
export class BusArrival {
  /* place: { stopX, groundY, z, fromX } for the bus; door: { x, z, floorY,
     curbZ } for the hotel's entrance (curbZ: the front edge of the base). */
  constructor(parent, { stopX, groundY, z, fromX, animate, door, season, hotelHalf, people = 6 }) {
    // a street that runs past the whole hotel and out of view on both sides
    this.road = makeRoad(parent, { fromX: fromX - 60, toX: door.x + 80, z, groundY, door })
    this.bus = makeBus()
    this.bus.position.set(animate ? fromX : stopX, groundY, z)
    // no trees where the group walks from the bus to the door
    const busFront = stopX + this.bus.userData.length / 2
    this.grounds = makeGrounds(parent, {
      season, hotelHalf, roadZ: z, groundY, door, keepClear: [[busFront - 0.5, door.x + 1.2]],
    })
    parent.add(this.bus)
    this.entrance = new Entrance(parent, { x: door.x, z: door.z, y: door.floorY })
    this.from = fromX
    this.stopX = stopX
    this.groundY = groundY
    this.animate = animate
    this.walkers = []
    this.lastT = 0
    this.busDoor = 0
    this.hotelDoor = 0
    if (!animate) return

    const colors = [0xb0533f, 0x4f7fa8, 0xc08a3e, 0x3f7d5c, 0x8a4f7d, 0x5c8f8f]
    const doorLocal = this.bus.userData.door
    for (let i = 0; i < people; i++) {
      const figure = traveller(colors[i % colors.length])
      figure.scale.setScalar(1.45)
      parent.add(figure)
      const lane = ((i % 3) - 1) * 0.22                     // they do not walk inside each other
      const out = new THREE.Vector3(stopX + doorLocal.x, groundY + 0.26, z + doorLocal.z)
      const path = [
        out,
        new THREE.Vector3(out.x, groundY, out.z + 0.55),
        new THREE.Vector3(busFront + 0.7 + lane, groundY, out.z + 0.55 + lane),
        new THREE.Vector3(door.x + lane, groundY, door.curbZ + 0.4),
        new THREE.Vector3(door.x + lane * 0.6, door.floorY, door.curbZ - 0.05),
        new THREE.Vector3(door.x + lane * 0.4, door.floorY, door.z + 0.15),
        new THREE.Vector3(door.x + lane * 0.4, door.floorY, door.z - 1.1),
      ]
      const lengths = path.slice(1).map((p, k) => p.distanceTo(path[k]))
      const total = lengths.reduce((a, b) => a + b, 0)
      const atDoor = lengths.slice(0, 5).reduce((a, b) => a + b, 0)
      this.walkers.push({ figure, path, lengths, total, atDoor, start: ARRIVED + 0.9 + i * 0.85 })
    }
    this.end = this.walkers.at(-1).start + this.walkers.at(-1).total / WALK_SPEED + 1.2
  }

  /* How much the camera should follow the bus now (1 = only the bus). */
  followWeight(t) {
    if (!this.animate) return 0
    return 1 - clamp01((t - ARRIVED + 0.4) / 2.8)
  }

  setBusDoor(k) {
    this.busDoor = k
    for (const { mesh, closed, side } of this.bus.userData.doorLeaves) {
      mesh.position.set(closed.x + side * 0.24 * k, closed.y, closed.z + 0.07 * Math.min(1, k * 3))
    }
  }

  /* t: seconds since the build began. Returns true while anything moves. */
  update(t) {
    if (!this.animate) return false
    const dt = Math.min(0.1, Math.max(0, t - this.lastT))
    this.lastT = t
    // smooth start, cruise, and a gentle stop by the hotel
    const drive = clamp01((t - DRIVE_FROM) / DRIVE_TIME)
    const eased = drive < 0.5 ? 2 * drive * drive : 1 - (-2 * drive + 2) ** 2 / 2
    const x = THREE.MathUtils.lerp(this.from, this.stopX, eased)
    const moved = x - this.bus.position.x
    this.bus.position.x = x
    // a light sway on the road, settling when it stops
    const sway = drive > 0 && drive < 1 ? Math.sin(t * 9) * 0.012 : 0
    this.bus.rotation.x = sway
    this.bus.position.y = this.groundY + Math.abs(sway) * 2
    for (const w of this.bus.userData.wheels) w.rotation.z -= moved / (0.29 * 1.3)

    let hotelOpen = false
    for (const w of this.walkers) {
      const s = (t - w.start) * WALK_SPEED
      const { figure } = w
      figure.visible = s > 0 && s < w.total
      if (Math.abs(s - w.atDoor) < 1.1) hotelOpen = true
      if (!figure.visible) continue
      let k = 0
      let left = s
      while (k < w.lengths.length - 1 && left > w.lengths[k]) left -= w.lengths[k++]
      const a = w.path[k]
      const b = w.path[k + 1]
      figure.position.lerpVectors(a, b, clamp01(left / w.lengths[k]))
      figure.position.y += Math.abs(Math.sin(s * 5.5)) * 0.05     // a light step
      figure.rotation.y = Math.atan2(b.x - a.x, b.z - a.z)
      const fade = clamp01((w.total - s) / 0.7)                   // inside, they fade into the lobby
      for (const m of figure.userData.materials) m.opacity = fade
    }

    const lastOut = (this.walkers.at(-1)?.start ?? 0) + 0.8
    const busTarget = t > ARRIVED + 0.2 && t < lastOut ? 1 : 0
    this.setBusDoor(this.busDoor + (busTarget - this.busDoor) * Math.min(1, dt * 5))
    this.entrance.set(this.entrance.k + ((hotelOpen ? 1 : 0) - this.entrance.k) * Math.min(1, dt * 5))
    return t < this.end
  }

  dispose() {
    for (const root of [this.road, this.grounds, this.bus, this.entrance.group, ...this.walkers.map((w) => w.figure)]) {
      root.traverse((o) => {
        if (!o.isMesh) return
        o.geometry.dispose()
        for (const m of [].concat(o.material)) { m.map?.dispose(); m.dispose() }
      })
      root.removeFromParent()
    }
  }
}

/* ---- Fireworks ---- */

const SPARK_COLORS = [0xd99a2b, 0xe0634b, 0x2f8f86, 0xc2477a, 0x3f6fb0, 0xc9973f]
const SPARKS = 120

/* Soft bursts that rise, open and fade: no flashing, nothing lights the page.
   Normal blending: on the light studio, added light would only turn white. */
export class Fireworks {
  constructor(parent) {
    this.parent = parent
    this.shells = []
  }

  /* area: { minX, maxX, minY, maxY, z } where the bursts may open. */
  celebrate(area, count = 6) {
    for (let i = 0; i < count; i++) {
      this.shells.push({
        delay: i * 0.55 + Math.random() * 0.25,
        from: new THREE.Vector3(THREE.MathUtils.lerp(area.minX, area.maxX, Math.random()), area.minY - 2.5, area.z),
        at: new THREE.Vector3(THREE.MathUtils.lerp(area.minX, area.maxX, Math.random()), THREE.MathUtils.lerp(area.minY, area.maxY, Math.random()), area.z),
        color: new THREE.Color(SPARK_COLORS[(i + Math.floor(Math.random() * 6)) % SPARK_COLORS.length]),
        age: 0,
      })
    }
  }

  get busy() { return this.shells.length > 0 }

  update(dt) {
    for (const s of this.shells) {
      s.age += dt
      const t = s.age - s.delay
      if (t < 0) continue
      if (!s.points) {
        s.points = points(SPARKS, 11)
        s.velocity = Array.from({ length: SPARKS }, () => new THREE.Vector3().randomDirection().multiplyScalar(3 + Math.random() * 2.2))
        this.parent.add(s.points)
      }
      const pos = s.points.geometry.attributes.position
      const col = s.points.geometry.attributes.color
      const rise = clamp01(t / 0.8)
      if (rise < 1) {
        // the rocket: one gold spark climbing
        const p = new THREE.Vector3().lerpVectors(s.from, s.at, easeOut(rise))
        s.points.geometry.setDrawRange(0, 1)
        pos.setXYZ(0, p.x, p.y, p.z)
        col.setXYZ(0, 0.85, 0.62, 0.3)
      } else {
        const u = t - 0.8
        s.points.geometry.setDrawRange(0, SPARKS)
        s.points.material.opacity = clamp01(1 - u / 1.8)
        for (let i = 0; i < SPARKS; i++) {
          const v = s.velocity[i]
          const k = (1 - Math.exp(-2.2 * u)) / 2.2           // they slow down as they spread
          pos.setXYZ(i, s.at.x + v.x * k, s.at.y + v.y * k - 0.9 * u * u, s.at.z + v.z * k)
          col.setXYZ(i, s.color.r, s.color.g, s.color.b)
        }
        if (u >= 1.8) s.done = true
      }
      pos.needsUpdate = true
      col.needsUpdate = true
    }
    for (const s of this.shells.filter((x) => x.done)) {
      s.points.geometry.dispose()
      s.points.material.dispose()
      s.points.removeFromParent()
    }
    this.shells = this.shells.filter((x) => !x.done)
  }

  dispose() {
    for (const s of this.shells) {
      if (!s.points) continue
      s.points.geometry.dispose()
      s.points.material.dispose()
      s.points.removeFromParent()
    }
    this.shells = []
  }
}

/* ---- The season of the stay ---- */

export function seasonOf(isoDate) {
  const month = Number(String(isoDate || '').slice(5, 7))
  if (!month) return null
  if (month === 12 || month <= 2) return 'winter'
  if (month <= 5) return 'spring'
  if (month <= 8) return 'summer'
  return 'autumn'
}

const SEASONS = {
  winter: { background: 0xd5dde7, colors: [0xffffff, 0xf4f8ff], count: 420, size: 6, fall: 0.9, sway: 0.35 },
  spring: { background: 0xeef0e6, colors: [], count: 0 },
  summer: { background: 0xf3e6cf, colors: [0xfff3c4], count: 40, size: 3, fall: -0.12, sway: 0.3 },
  autumn: { background: 0xeee2d2, colors: [0xc8642e, 0xd99a3a, 0xa8432c, 0xe0b04a], count: 140, size: 8, fall: 0.6, sway: 1.1 },
}

export const seasonBackground = (season) => SEASONS[season]?.background ?? null

export class Weather {
  /* box: THREE.Box3 the particles fill (around the hotel). */
  constructor(scene, season, box, { light = false } = {}) {
    this.scene = scene
    this.season = season
    this.look = SEASONS[season]
    this.box = box.clone()
    this.extras = []
    const count = Math.round(this.look.count * (light ? 0.55 : 1))
    this.cloud = points(count, this.look.size)
    const pos = this.cloud.geometry.attributes.position
    const col = this.cloud.geometry.attributes.color
    const c = new THREE.Color()
    this.phase = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      pos.setXYZ(i, ...this.randomPoint())
      c.set(this.look.colors[i % this.look.colors.length])
      col.setXYZ(i, c.r, c.g, c.b)
      this.phase[i] = Math.random() * Math.PI * 2
    }
    this.cloud.material.opacity = season === 'summer' ? 0.7 : 0.95
    scene.add(this.cloud)
    if (season === 'summer') this.addSun()
  }

  randomPoint() {
    const { min, max } = this.box
    return [THREE.MathUtils.lerp(min.x, max.x, Math.random()), THREE.MathUtils.lerp(min.y, max.y, Math.random()), THREE.MathUtils.lerp(min.z, max.z, Math.random())]
  }

  addSun() {
    const c = document.createElement('canvas')
    c.width = c.height = 256
    const g = c.getContext('2d')
    const r = g.createRadialGradient(128, 128, 10, 128, 128, 128)
    r.addColorStop(0, 'rgba(255,236,180,1)')
    r.addColorStop(0.28, 'rgba(255,214,140,0.95)')
    r.addColorStop(0.32, 'rgba(255,205,130,0.35)')
    r.addColorStop(1, 'rgba(255,200,120,0)')
    g.fillStyle = r
    g.fillRect(0, 0, 256, 256)
    const texture = new THREE.CanvasTexture(c)
    texture.colorSpace = THREE.SRGBColorSpace
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
    const { min, max } = this.box
    const size = (max.x - min.x) * 0.32
    sun.scale.set(size, size, 1)
    sun.position.set(min.x + size * 0.45, max.y - size * 0.35, min.z - 4)
    this.scene.add(sun)
    this.extras.push(sun)
  }

  update(dt, now) {
    const pos = this.cloud.geometry.attributes.position
    const { min, max } = this.box
    const { fall, sway } = this.look
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - fall * dt
      let x = pos.getX(i) + Math.sin(now / 1400 + this.phase[i]) * sway * dt
      if (y < min.y) y = max.y
      if (y > max.y) y = min.y
      if (x < min.x) x = max.x
      if (x > max.x) x = min.x
      pos.setXY(i, x, y)
    }
    pos.needsUpdate = true
  }

  dispose() {
    this.cloud.geometry.dispose()
    this.cloud.material.dispose()
    this.cloud.removeFromParent()
    for (const e of this.extras) { e.material.map?.dispose(); e.material.dispose(); e.removeFromParent() }
  }
}
