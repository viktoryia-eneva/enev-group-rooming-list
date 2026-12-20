/* The little stories around the 3D hotel, all drawn in code (no models):
   - the Enev bus brings the group to the door while the hotel is built,
   - fireworks over the roof once everyone has a bed,
   - the weather of the stay's season (snow, sun, autumn leaves; spring is
     just a fresher light).
   Plain three.js; HotelScene owns them and calls update() every frame. */
import * as THREE from 'three'

const NAVY = 0x1b2a47
const GOLD = 0xd2ab67
const clamp01 = (v) => Math.min(1, Math.max(0, v))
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

  // the door, front right (the side that faces the hotel)
  add(new THREE.BoxGeometry(0.5, H - 0.32, 0.022), glass, L - 0.48, lift + (H - 0.32) / 2 + 0.06, W / 2 + 0.036)
  add(new THREE.BoxGeometry(0.02, H - 0.32, 0.026), pearl, L - 0.48, lift + (H - 0.32) / 2 + 0.06, W / 2 + 0.038)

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
  bus.userData = { wheels, length: L * 1.3, door: new THREE.Vector3(L / 2 - 0.48, 0, W / 2 + 0.2).multiplyScalar(1.3) }
  return bus
}

/* The bus drives in, stops at the lobby, and its people walk inside. */
export class BusArrival {
  constructor(parent, { stopX, lobbyX, groundY, z, fromX, animate, people = 5 }) {
    this.bus = makeBus()
    this.bus.position.set(animate ? fromX : stopX, groundY, z)
    parent.add(this.bus)
    this.from = fromX
    this.stopX = stopX
    this.animate = animate
    this.walkers = []
    if (!animate) return
    const colors = [0xb0533f, 0x4f7fa8, 0xc08a3e, 0x3f7d5c, 0x8a4f7d, 0x5c8f8f]
    const geometry = new THREE.CapsuleGeometry(0.13, 0.32, 4, 8)
    for (let i = 0; i < people; i++) {
      const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.6, transparent: true }))
      m.visible = false
      m.castShadow = true
      parent.add(m)
      this.walkers.push(m)
    }
    this.lobby = new THREE.Vector3(lobbyX, groundY, z - 2.6)
  }

  /* t: seconds since the build began. Returns true while still moving. */
  update(t) {
    if (!this.animate) return false
    const drive = clamp01((t - 0.2) / 2.6)
    const x = THREE.MathUtils.lerp(this.from, this.stopX, easeOut(drive))
    const moved = x - this.bus.position.x
    this.bus.position.x = x
    for (const w of this.bus.userData.wheels) w.rotation.z -= moved / (0.29 * 1.3)
    const door = this.bus.position.clone().add(this.bus.userData.door)
    let moving = drive < 1
    this.walkers.forEach((m, i) => {
      const u = (t - 3.0 - i * 0.45) / 1.6
      m.visible = u > 0 && u < 1
      if (!m.visible) return
      moving = true
      m.position.lerpVectors(door, this.lobby, u)
      m.position.y = this.bus.position.y + 0.3 + Math.abs(Math.sin(u * Math.PI * 5)) * 0.06
      m.material.opacity = u < 0.8 ? 1 : (1 - u) / 0.2
    })
    return moving || t < 3.0 + this.walkers.length * 0.45 + 1.6
  }

  dispose() {
    this.bus.traverse((o) => {
      if (!o.isMesh) return
      o.geometry.dispose()
      for (const m of [].concat(o.material)) { m.map?.dispose(); m.dispose() }
    })
    this.bus.removeFromParent()
    for (const m of this.walkers) { m.material.dispose(); m.removeFromParent() }
    this.walkers[0]?.geometry.dispose()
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
