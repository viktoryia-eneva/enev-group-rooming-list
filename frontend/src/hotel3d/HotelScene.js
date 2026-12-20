/* The symbolic 3D hotel of one stay (agreed look: design/hotel-3d.html).
   It is built from the stay's rooms, never from a real hotel's layout:
   a gold-lit base, a ground floor (reception, bar, lounge), 1-5 rooms per
   floor, a roof terrace on every column and the hotel's name above.
   Occupied rooms are lit, empty rooms stay dark. Around it (extras.js): the
   Enev bus brings the group, fireworks when everyone has a bed, and the
   weather of the stay's season. The room modules come from
   the owner's Blender file (design/blender → public/models/*.glb).

   Plain three.js, no React: HotelView.jsx owns one HotelScene and hands it
   the rooming (the same data the list shows) after every change. */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { BusArrival, Fireworks, Weather, seasonBackground, seasonOf } from './extras.js'
import { mergeByMaterial } from './merge.js'

const ROOM_W = 5.42
const ROOM_H = 2.34
const BASE_W = 5.8
const STUDIO = 0xefe8dc
const VIEW_DIR = new THREE.Vector3(3.7, 8.5, 19).normalize()   // the camera angle from the Blender file
const NAMES = ['sgl', 'dbl', 'twin', 'tpl', 'lobby', 'bar', 'lounge', 'base', 'roof']
const GROUND = {
  1: ['LOBBY'], 2: ['LOBBY', 'BAR'], 3: ['BAR', 'LOBBY', 'LOUNGE'],
  4: ['BAR', 'LOBBY', 'LOUNGE', 'BAR'], 5: ['LOUNGE', 'BAR', 'LOBBY', 'BAR', 'LOUNGE'],
}
const WALLS = [null, '#cdd5c3', '#ead0c0', '#cbd5df', '#ecd9b0', '#dcc9d6']
const GLOW = /Luminous shade|City gold|City lights/
const SHELL = /Midnight navy|Navy trim|Blue hour glazing/       // the building itself never dims
const DROP = 0.7
const SETTLE = 0.45
const LIGHTS = 0.7
const FLICKER = [0.7, 0.05, 0.9, 0.15, 0.55, 1]
const LAMP = new THREE.Color(0xffa860)
const clamp01 = (v) => Math.min(1, Math.max(0, v))

/* Quality steps for slower graphics cards: the glow around lamps, whether
   shadows follow things while they move, and the extra pixels of a sharp
   screen. Never fewer pixels than the page itself has: below that the
   hotel looked blurred and blocky. The hotel measures its own speed and
   steps down until it is smooth; the step is remembered on this computer,
   so the next visit starts there. */
const QUALITY = [
  { ratio: 2, bloom: true, movingShadows: true },
  { ratio: 1.5, bloom: false, movingShadows: true },
  { ratio: 1.5, bloom: false, movingShadows: false },
  { ratio: 1.25, bloom: false, movingShadows: false },
]
const QUALITY_KEY = 'enev-hotel3d-quality-2'           // -2: the old steps could go blurry
const pixelRatio = (q, max) => Math.max(1, Math.min(devicePixelRatio, max, q.ratio))
const SLOW_FRAME_MS = 26                                  // below ~38 frames a second
function savedQuality() {
  try {
    localStorage.removeItem('enev-hotel3d-quality')     // the old, blurry steps
    const n = Number(localStorage.getItem(QUALITY_KEY))
    return Number.isInteger(n) && n > 0 && n < QUALITY.length ? n : 0
  } catch {
    return 0
  }
}

/* The models are big: load them once for the whole app. */
let templatesPromise = null
function loadTemplates() {
  if (!templatesPromise) {
    // The models are compressed (meshopt geometry, WebP textures): design/models → public/models
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    templatesPromise = Promise.all(NAMES.map((n) => loader.loadAsync(`/models/${n}.glb`).then((g) => g.scene)))
      .then((scenes) => {
        const templates = Object.fromEntries(scenes.map((s, i) => [NAMES[i].toUpperCase(), s]))
        for (const t of Object.values(templates)) {          // our own lights replace the exported ones
          const drop = []
          t.traverse((o) => { if (o.isLight) drop.push(o) })
          drop.forEach((o) => o.removeFromParent())
        }
        // one mesh per material: a room draws in a few calls, not ~24
        for (const name of Object.keys(templates)) templates[name] = mergeByMaterial(templates[name])
        return templates
      })
      .catch((error) => {
        templatesPromise = null
        throw error
      })
  }
  return templatesPromise
}

/* Start fetching the models early (e.g. before the 3D view is opened). */
export const preloadModels = () => loadTemplates().catch(() => {})

export const isPhone = () => innerWidth < 760

/* Rooms per floor: a big group gets a wider hotel, not a thin tower;
   a phone held upright gets a taller, narrower one */
const colsFor = (count) => {
  if (count <= 4) return 1
  if (isPhone()) {
    // a narrow screen: a big group still gets a squat hotel, not a thin
    // tower seen from far away
    return count <= 10 ? 2 : count <= 30 ? 3 : count <= 60 ? 4 : 5
  }
  if (count <= 10) return 2
  return count <= 24 ? 3 : count <= 48 ? 4 : 5
}

export class HotelScene {
  /* stage: the element to fill. makePlate(room) -> HTMLElement for a room's plate.
     makeLobbyPlate() -> HTMLElement for the reception. */
  constructor(stage, { makePlate, makeLobbyPlate, onPick }) {
    this.stage = stage
    this.makePlate = makePlate
    this.makeLobbyPlate = makeLobbyPlate
    this.onPick = onPick
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.built = []
    this.byId = new Map()
    this.layoutKey = ''
    this.intro = false
    this.introK = 0
    this.lastTouch = 0
    this.lastFrame = 0
    this.buildStart = 0
    this.frameBox = new THREE.Box3()
    this.finalView = { target: new THREE.Vector3(), h: 1 }
    this.disposed = false
    this.motion = true                                     // the office can stop the weather and the turning
    this.season = null

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    // Phones: fewer pixels and smaller shadows, so the hotel stays smooth and cool
    const light = isPhone()
    this.maxRatio = light ? 1.5 : 2
    this.quality = savedQuality()
    this.frameTimes = []
    renderer.setPixelRatio(pixelRatio(QUALITY[this.quality], this.maxRatio))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    // Shadows are redrawn only while something moves (see animate), not every frame
    renderer.shadowMap.autoUpdate = false
    stage.append(renderer.domElement)
    this.renderer = renderer

    const labels = new CSS2DRenderer()
    labels.domElement.className = 'hotel-labels'
    stage.append(labels.domElement)
    this.labels = labels

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(STUDIO)
    this.pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = 0.4
    this.scene = scene
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200)

    const controls = new OrbitControls(this.camera, renderer.domElement)
    controls.enableDamping = true
    controls.enablePan = false
    controls.enableZoom = false                            // the mouse wheel keeps scrolling the page
    controls.minZoom = 0.7
    controls.maxZoom = 2.6
    controls.minAzimuthAngle = -0.75
    controls.maxAzimuthAngle = 0.95
    controls.minPolarAngle = 0.85
    controls.maxPolarAngle = 1.5
    controls.addEventListener('start', () => { this.lastTouch = Infinity; this.intro = false; this.flight = null })
    controls.addEventListener('end', () => { this.lastTouch = performance.now() })
    this.controls = controls

    // Studio lights, after the Blender file: warm softbox key, soft front fill, cool rim
    scene.add(new THREE.HemisphereLight(0xfff6ea, 0xb9a88f, 0.45))
    const key = new THREE.DirectionalLight(0xffe2c4, 1.5)
    key.position.set(8, 22, 14)
    key.castShadow = true
    key.shadow.mapSize.setScalar(light ? 1024 : 2048)
    key.shadow.radius = 6
    key.shadow.bias = -0.0004
    scene.add(key, key.target)
    this.key = key
    const fill = new THREE.DirectionalLight(0xf3efe8, 0.6)
    fill.position.set(-6, 6, 16)
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.7)
    rim.position.set(-10, 18, -4)
    scene.add(fill, rim)

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.22, color: 0x5a4630 }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.27
    ground.receiveShadow = true
    scene.add(ground)

    const composer = new EffectComposer(renderer)
    // No ambient occlusion: it drew the whole hotel a second time every frame
    composer.addPass(new RenderPass(scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(stage.clientWidth || 1, stage.clientHeight || 1), 0.18, 0.45, 0.97)
    this.bloom.enabled = QUALITY[this.quality].bloom
    composer.addPass(this.bloom)
    composer.addPass(new OutputPass())
    this.composer = composer

    this.hotel = new THREE.Group()
    scene.add(this.hotel)
    this.fireworks = new Fireworks(scene)
    this.ringGeometry = new THREE.RingGeometry(0.96, 1, 64).rotateX(-Math.PI / 2)
    this.ray = new THREE.Raycaster()

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(stage)
    this.onPointerMove = (e) => { if (e.pointerType === 'mouse') this.hoverAt(e.clientX, e.clientY) }
    this.onClick = (e) => {
      const room = this.hoverAt(e.clientX, e.clientY)
      this.onPick?.(room?.id ?? null)
    }
    renderer.domElement.addEventListener('pointermove', this.onPointerMove)
    renderer.domElement.addEventListener('click', this.onClick)

    this.resize()
    // Draw only while the hotel is on screen: scrolled away it costs no battery
    this.loop = (now) => this.animate(now)
    this.visibility = new IntersectionObserver(([entry]) => {
      renderer.setAnimationLoop(entry.isIntersecting && !this.disposed ? this.loop : null)
      // The building show waits until enough of the hotel is in view to enjoy it
      this.onScreen = entry.intersectionRatio >= 0.35 || entry.intersectionRect.height > innerHeight * 0.5
    }, { threshold: [0, 0.2, 0.35, 0.5, 1] })
    this.visibility.observe(stage)
  }

  load() {
    return loadTemplates().then((t) => { this.templates = t })
  }

  /* rooms: [{ id, room_type, ...anything the plates need }], in the order to build.
     The hotel is rebuilt when the set of rooms changes; otherwise only the
     plates and lights change. hotelName: the glowing sign. */
  show(rooms, { hotelName, subtitle, animate, allHome = false, checkIn = null }) {
    if (!this.templates || this.disposed) return
    this.last = { rooms, hotelName, subtitle, allHome, checkIn }
    // Everyone has a bed: the whole hotel glows a little warmer (and fireworks)
    this.allHome = allHome && rooms.length > 0
    if (!this.allHome) this.celebrated = false
    this.season = seasonOf(checkIn)
    const key = rooms.map((r) => `${r.id}:${r.room_type}`).join(',') + `|${colsFor(rooms.length)}|${this.season}`
    if (key !== this.layoutKey) {
      this.layoutKey = key
      this.build(rooms, animate && !this.reduceMotion)
    }
    for (const room of rooms) {
      const built = this.byId.get(room.id)
      if (!built) continue
      built.data = room
      built.lit = room.guests.length > 0
      const plate = this.makePlate(room, built.no)
      built.label.element.replaceChildren(...plate.childNodes)
      built.label.element.className = plate.className + (built.shown ? ' show' : '') + (built.hover ? ' hover' : '') + (built.target ? ' drop-target' : '')
    }
    if (this.lobbyLabel) {
      const plate = this.makeLobbyPlate()
      this.lobbyLabel.element.replaceChildren(...plate.childNodes)
      this.lobbyLabel.element.className = plate.className + ' show'
    }
    this.setSign(hotelName, subtitle)
  }

  /* The office can stop what moves by itself (weather, turning, fireworks). */
  /* Fly the camera to a room the office tapped (to see who is in it), or
     back to the whole hotel with null. */
  focusRoom(id) {
    const room = id === null ? null : this.byId.get(id)
    if ((room ?? null) === (this.focused ?? null)) return
    this.focused = room ?? null
    this.intro = false
    const box = room ? new THREE.Box3().setFromObject(room.group) : null
    const aspect = (this.stage.clientWidth || 1) / (this.stage.clientHeight || 1)
    const size = box?.getSize(new THREE.Vector3())
    this.flight = {
      start: performance.now(),
      fromTarget: this.controls.target.clone(),
      fromZoom: this.camera.zoom,
      toTarget: room ? box.getCenter(new THREE.Vector3()) : this.finalView.target.clone(),
      toZoom: room ? this.finalView.h / (Math.max(size.y * 1.9, (size.x * 1.7) / aspect) / 2) : 1,
    }
    this.lastTouch = room ? Infinity : performance.now()   // no turning while a room is shown
  }

  flyToRoom(now) {
    const f = this.flight
    const k = this.reduceMotion ? 1 : clamp01((now - f.start) / 900)
    const e = k * k * (3 - 2 * k)
    const offset = this.camera.position.clone().sub(this.controls.target)
    this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e)
    this.camera.position.copy(this.controls.target).add(offset)
    this.camera.zoom = THREE.MathUtils.lerp(f.fromZoom, f.toZoom, e)
    this.camera.updateProjectionMatrix()
    if (k >= 1) this.flight = null
  }

  setMotion(on) {
    this.motion = on
    if (!on) this.fireworks.dispose()
  }

  /* Build the hotel again from the ground, with the whole show. */
  replay() {
    if (!this.last || this.disposed) return
    this.layoutKey = ''
    this.show(this.last.rooms, { ...this.last, animate: true })
  }

  setSign(title, subtitle) {
    if (!this.signEl) return
    const key = `${title}|${subtitle}`
    if (this.signKey === key) return
    this.signKey = key
    const h = document.createElement('p')
    h.className = 'hotel-sign-title'
    h.replaceChildren(...[...(title || '')].map((ch, i) => {
      const span = document.createElement('span')
      span.textContent = ch
      span.style.setProperty('--i', i)
      return span
    }))
    const p = document.createElement('p')
    p.className = 'hotel-sign-sub'
    p.textContent = subtitle || ''
    this.signEl.replaceChildren(h, p)
  }

  /* One copy of each material per room (so its light can change alone),
     shared by all the room's meshes. No lamp of its own: a light per room
     made every frame and every shader slow; a warm glow stands in for it. */
  makeRoom(type, wall = null) {
    const group = this.templates[type].clone(true)
    const copies = new Map()
    const glow = []
    const inside = []
    group.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = true
      if (SHELL.test(o.material.name)) return
      let copy = copies.get(o.material)
      if (!copy) {
        copy = o.material.clone()
        copies.set(o.material, copy)
        if (GLOW.test(copy.name)) {
          copy.userData.emissive = copy.emissive.clone()
          glow.push(copy)
        } else {
          if (wall && copy.name.startsWith('Warm plaster')) copy.color.set(wall)
          copy.userData.color = copy.color.clone()
          inside.push(copy)
        }
      }
      o.material = copy
    })
    return { group, glow, inside }
  }

  setLight(room, f) {
    const warm = 0.14 * f * (room.lampScale ?? 1)
    for (const m of room.glow) m.emissive.copy(m.userData.emissive).multiplyScalar(0.04 + 0.96 * f)
    for (const m of room.inside) {
      m.color.copy(m.userData.color).multiplyScalar(0.22 + 0.78 * f)
      m.emissive?.copy(LAMP).multiplyScalar(warm)
    }
  }

  clear() {
    this.hotel.traverse((o) => {
      if (o.isMesh && o.material && o.userData.ownMaterial !== false) {
        for (const m of [].concat(o.material)) if (m !== this.ringMaterial) m.dispose?.()
      }
    })
    this.hotel.clear()
    this.labels.domElement.replaceChildren()
    this.bus?.dispose()
    this.bus = null
    this.weather?.dispose()
    this.weather = null
    this.fireworks.dispose()
    this.built = []
    this.byId = new Map()
    this.lobbyLabel = null
    this.focused = null
    this.flight = null
  }

  build(rooms, animate) {
    this.clear()
    const count = rooms.length
    const cols = colsFor(Math.max(count, 1))
    const floors = Math.max(1, Math.ceil(count / cols))

    const base = this.templates.BASE.clone(true)
    base.scale.x = (cols * ROOM_W + 0.38) / BASE_W
    base.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
    this.hotel.add(base)

    const colX = (c) => (c - (cols - 1) / 2) * ROOM_W
    const ground = GROUND[cols].map((type, c) => {
      const room = this.makeRoom(type)
      room.to = new THREE.Vector3(colX(c), 0, 0)
      room.from = new THREE.Vector3(colX(c) + (c % 2 ? 1.4 : -1.4), 6.5, 0)
      room.tilt = c % 2 ? -0.15 : 0.15
      room.start = 0.3 + c * 0.38
      room.lit = true
      room.lampScale = type === 'LOBBY' ? 0.25 : 0.6
      room.isLobby = type === 'LOBBY'
      return room
    })
    const roomStart = 0.3 + ground.length * 0.38 + 0.2
    const step = Math.min(0.4, 13 / Math.max(rooms.length, 1))   // a big hotel still builds in ~14 s

    const roomsBuilt = rooms.map((data, i) => {
      const f = Math.floor(i / cols)
      const c = i % cols
      const room = this.makeRoom(data.room_type, WALLS[(data.id * 7 + 3) % WALLS.length])
      const x = colX(c)
      const y = (f + 1) * ROOM_H
      room.id = data.id
      room.data = data
      room.no = `${f + 1}0${c + 1}`
      room.to = new THREE.Vector3(x, y, 0)
      room.from = new THREE.Vector3(x + (i % 2 ? -1.4 : 1.4), y + 6.5, 0)
      room.tilt = i % 2 ? 0.15 : -0.15
      room.start = roomStart + i * step
      room.lit = data.guests.length > 0
      this.byId.set(data.id, room)
      return room
    })

    const tops = []
    roomsBuilt.forEach((r, i) => { tops[i % cols] = r })
    if (!tops.length) tops.push(...ground.slice(0, cols))
    const roofs = tops.map((top, c) => {
      const group = this.templates.ROOF.clone(true)
      group.traverse((o) => { if (o.isMesh) o.castShadow = true })
      return {
        group, glow: [], inside: [], lit: false, isRoof: true,
        to: top.to.clone(), from: top.to.clone().add(new THREE.Vector3(0, 5, 0)),
        start: roomStart + rooms.length * step + 0.4 + c * 0.22,
      }
    })

    this.built = [...ground, ...roomsBuilt, ...roofs]
    for (const room of this.built) {
      if (room.id != null || room.isLobby) {
        const element = document.createElement('div')
        element.className = 'plate'
        const label = new CSS2DObject(element)
        // low in the room's opening, clearly inside it (the lobby's a bit higher, over the bus)
        label.position.set(0, room.isLobby ? 2.05 : 0.5, 2.0)
        room.group.add(label)
        room.label = label
        if (room.isLobby) this.lobbyLabel = label
      }
      this.setLight(room, 0)
      room.group.scale.setScalar(animate ? 0 : 1)
      room.group.position.copy(animate ? room.from : room.to)
      room.group.userData.room = room
      this.hotel.add(room.group)
      if (animate) this.addRipple(room)
    }

    const top = (floors + 1) * ROOM_H
    this.signEl = document.createElement('div')
    this.signEl.className = 'hotel-sign'
    this.signKey = null
    const sign = new CSS2DObject(this.signEl)
    sign.position.set(0, top + 3.3, 0)
    this.hotel.add(sign)

    // The Enev bus parks in front of the lobby (it drives in during the show)
    const lobbyX = colX(Math.max(0, GROUND[cols].indexOf('LOBBY')))
    // ...and the group walks from it through the hotel's front door
    const lobbyBox = new THREE.Box3().setFromObject(this.templates.LOBBY)
    base.updateMatrixWorld(true)
    const baseBox = new THREE.Box3().setFromObject(base)
    // parked well away from the door, so the walk to it is easy to follow
    const busX = lobbyX - 7.2
    const busZ = Math.max(6, baseBox.max.z + 4)
    this.bus = new BusArrival(this.hotel, {
      stopX: busX, groundY: -0.27, z: busZ, fromX: busX - 22, animate, season: this.season, hotelHalf: (cols * ROOM_W) / 2,
      door: { x: lobbyX, z: lobbyBox.max.z + 0.02, floorY: Math.max(lobbyBox.min.y, baseBox.max.y), curbZ: baseBox.max.z },
    })
    this.top = top
    this.cols = cols

    this.frameBox.set(new THREE.Vector3(Math.min(-(cols * ROOM_W) / 2 - 0.6, busX - 3.6), -2.9, -2), new THREE.Vector3((cols * ROOM_W) / 2, top + 5.2, 4.8))

    // The season of the stay: its sky colour and what falls from it
    this.scene.background.set(seasonBackground(this.season) ?? STUDIO)
    if (this.season) {
      const half = (cols * ROOM_W) / 2 + 6
      this.weather = new Weather(this.scene, this.season,
        new THREE.Box3(new THREE.Vector3(-half, -0.3, -3), new THREE.Vector3(half, top + 6, 6)), { light: isPhone() })
    }
    this.celebrated = false
    this.fitCamera()
    this.animated = animate
    this.intro = animate
    this.introK = 0
    this.buildStart = performance.now() / 1000 - (animate ? 0 : 100)
    this.shadowDirty = true
    // Prepare the shaders without freezing the page, then start the show
    this.compiled = false
    this.pendingStart = animate                          // the clock starts once it is on screen
    this.renderer.compileAsync(this.scene, this.camera).catch(() => {}).then(() => {
      if (!this.disposed) this.compiled = true
    })
  }

  addRipple(room) {
    const ring = new THREE.Mesh(this.ringGeometry, new THREE.MeshBasicMaterial({
      color: 0xe8b866, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    }))
    ring.position.copy(room.to).add(new THREE.Vector3(0, 0.3, 0))
    ring.visible = false
    this.hotel.add(ring)
    room.ring = ring
  }

  fitCamera() {
    const { camera, controls } = this
    const center = this.frameBox.getCenter(new THREE.Vector3())
    const size = this.frameBox.getSize(new THREE.Vector3())
    const aspect = (this.stage.clientWidth || 1) / (this.stage.clientHeight || 1)
    const h = Math.max(size.y * 1.12, (size.x * 1.15) / aspect) / 2
    camera.left = -h * aspect
    camera.right = h * aspect
    camera.top = h
    camera.bottom = -h
    controls.target.copy(center)
    this.finalView.target.copy(controls.target)
    this.finalView.h = h
    camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 60)
    camera.zoom = 1
    camera.updateProjectionMatrix()
    controls.update()
    this.key.target.position.copy(center)
  }

  placeRoom(r, t) {
    const since = t - r.start
    if (!this.animated || since >= DROP + SETTLE) {
      r.group.position.copy(r.to)
      r.group.scale.setScalar(1)
      r.group.rotation.z = 0
    } else if (since < DROP) {
      const p = clamp01(since / DROP)
      const fall = p * p
      r.group.position.lerpVectors(r.from, r.to, fall)
      r.group.scale.setScalar(p <= 0 ? 0 : Math.min(1, 0.35 + p * 1.6))
      r.group.rotation.z = (r.tilt ?? 0) * (1 - fall)
    } else {
      const u = (since - DROP) / SETTLE
      const wobble = Math.exp(-5 * u) * Math.cos(13 * u)
      r.group.position.copy(r.to)
      r.group.rotation.z = 0
      r.group.scale.set(1 + 0.05 * wobble, 1 - 0.1 * wobble, 1 + 0.05 * wobble)
    }
    if (r.ring) {
      const u = (t - r.start - DROP) / 0.8
      r.ring.visible = u > 0 && u < 1
      if (r.ring.visible) {
        const grow = 1 + u * 0.9
        r.ring.scale.set(ROOM_W * 0.55 * grow, 1, 2.1 * grow)
        r.ring.material.opacity = 0.75 * (1 - u) * (1 - u)
      }
    }
    if (r.hover || r.target) r.group.position.y += 0.12
  }

  lightLevel(r, t) {
    if (!this.animated) return 1
    const u = (t - r.start - DROP - 0.1) / LIGHTS
    if (u <= 0) return 0
    if (u >= 1) return 1
    return u < 0.6 ? FLICKER[Math.floor((u / 0.6) * FLICKER.length)] : 1
  }

  flyCamera(t, dt, allLanded) {
    const { camera, controls, finalView } = this
    let landedTop = 0
    let top = 0
    for (const r of this.built) {
      top = Math.max(top, r.to.y)
      if (t - r.start >= DROP) landedTop = Math.max(landedTop, r.to.y)
    }
    const goal = allLanded ? 1 : (top ? landedTop / top : 1) * 0.9
    this.introK += (goal - this.introK) * Math.min(1, dt * 1.1)
    const k = this.introK
    let h = finalView.h * (0.5 + 0.5 * k)
    const target = new THREE.Vector3().copy(finalView.target)
    target.y = THREE.MathUtils.lerp(this.frameBox.min.y + h * 0.85, finalView.target.y, k)
    // First the camera rides along with the bus, close enough to see it
    // drive (on a phone too), then pulls back and turns to the hotel
    const follow = this.bus?.followWeight(t) ?? 0
    if (follow > 0) {
      const ease = follow * follow * (3 - 2 * follow)
      const bus = this.bus.bus
      const aspect = (this.stage.clientWidth || 1) / (this.stage.clientHeight || 1)
      const near = Math.min(h, Math.max(4.5, (bus.userData.length * 1.5) / aspect))
      h = THREE.MathUtils.lerp(h, near, ease)
      target.x = THREE.MathUtils.lerp(target.x, bus.position.x + 1.5, ease)
      target.y = THREE.MathUtils.lerp(target.y, bus.position.y + near * 0.35, ease)
    }
    camera.zoom = finalView.h / h
    camera.updateProjectionMatrix()
    controls.target.copy(target)
    const dir = VIEW_DIR.clone().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -0.55 * (1 - k))
    camera.position.copy(target).addScaledVector(dir, 60)
    if (allLanded && k > 0.995 && follow === 0) this.intro = false     // a small hotel waits for the bus
  }

  animate(now) {
    if (this.disposed || !this.compiled) return
    if (this.pendingStart) {
      this.buildStart = now / 1000
      if (this.onScreen) this.pendingStart = false
    }
    const t = now / 1000 - this.buildStart
    if (this.lastFrame && t > 0.5) this.watchSpeed(now - this.lastFrame)
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000)
    this.lastFrame = now
    let allLanded = true
    let allLit = true
    for (const r of this.built) {
      if (this.animated && t - r.start < DROP + SETTLE) allLanded = false
      this.placeRoom(r, t)
      const level = this.lightLevel(r, t)
      if (level < 1) allLit = false
      const warm = this.allHome ? 1.18 + (this.reduceMotion ? 0 : 0.1 * Math.sin(now / 900 + (Number(r.no) || 0))) : 1
      const focus = r.hover || r.target
      this.setLight(r, r.lit ? level * warm * (focus ? 1.45 : 1) : (focus ? 0.45 * level : 0))
      if (level > 0.5 && r.label && !r.shown) {
        r.shown = true
        r.label.element.classList.add('show')
      }
    }
    if (allLanded && allLit) this.signEl?.classList.add('show')
    const busMoving = this.bus?.update(t)
    const lively = this.motion && !this.reduceMotion
    if (lively) this.weather?.update(dt, now)
    // Everyone has a bed and the hotel stands: fireworks over the roof, once
    if (this.allHome && allLanded && allLit && !this.celebrated && this.onScreen) {
      this.celebrated = true
      const half = (this.cols * ROOM_W) / 2
      if (lively) this.fireworks.celebrate({ minX: -half, maxX: half, minY: this.top + 2.6, maxY: this.top + 4.4, z: -1.5 })
    }
    if (this.fireworks.busy) this.fireworks.update(dt)
    if (this.intro) this.flyCamera(t, dt, allLanded)
    else if (this.flight) this.flyToRoom(now)
    this.controls.autoRotate = !this.intro && allLanded && lively && now - this.lastTouch > 4000 && !this.dragging
    this.controls.autoRotateSpeed = 0.5 * Math.sin(now / 6000)
    this.controls.update()
    // Redrawing the whole hotel's shadows is the heaviest work of a frame:
    // while things move, every third frame is enough for the eye.
    this.shadowFrame = ((this.shadowFrame ?? 0) + 1) % 3
    const moving = !allLanded || busMoving
    const followMoves = QUALITY[this.quality].movingShadows
    if (this.shadowDirty || (moving && followMoves && this.shadowFrame === 0) || (!moving && this.wasMoving)) {
      this.renderer.shadowMap.needsUpdate = true
      this.shadowDirty = false
    }
    this.wasMoving = moving
    this.composer.render()
    this.labels.render(this.scene, this.camera)
  }

  /* The room under a point of the screen (for hover, tap and drop). */
  roomAt(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null
    const pointer = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.ray.setFromCamera(pointer, this.camera)
    const hit = this.ray.intersectObjects(this.built.map((r) => r.group), true)[0]
    for (let o = hit?.object; o; o = o.parent) if (o.userData.room) return o.userData.room.id != null ? o.userData.room : null
    return null
  }

  hoverAt(clientX, clientY) {
    const target = this.roomAt(clientX, clientY)
    if (target !== this.hovered) this.shadowDirty = true
    this.hovered = target
    for (const r of this.built) {
      r.hover = r === target
      r.label?.element.classList.toggle('hover', r.hover)
    }
    return target
  }

  /* While dragging: lift and mark the room a person would land in. */
  dragOver(clientX, clientY) {
    this.dragging = true
    const target = this.roomAt(clientX, clientY)
    if (target !== this.dropTarget) this.shadowDirty = true
    this.dropTarget = target
    for (const r of this.built) {
      r.target = r === target
      r.label?.element.classList.toggle('drop-target', r.target)
    }
    return target?.id ?? null
  }

  dragEnd() {
    this.dragging = false
    this.dropTarget = null
    this.shadowDirty = true
    for (const r of this.built) {
      r.target = false
      r.label?.element.classList.remove('drop-target')
    }
  }

  /* Slow for two measures in a row (not one heavy moment, such as the
     rooms being set up): one quality step down. Only while the page is in
     front (a hidden tab's frames say nothing). */
  watchSpeed(ms) {
    if (document.hidden || ms > 1000 || this.quality >= QUALITY.length - 1) return
    this.frameTimes.push(ms)
    if (this.frameTimes.length < 45) return
    const sorted = this.frameTimes.sort((a, b) => a - b)
    const median = sorted[sorted.length >> 1]
    this.frameTimes = []
    this.slowMeasures = median < SLOW_FRAME_MS ? 0 : (this.slowMeasures ?? 0) + 1
    if (this.slowMeasures < 2) return
    this.slowMeasures = 0
    this.quality += 1
    try { localStorage.setItem(QUALITY_KEY, String(this.quality)) } catch { /* private mode */ }
    const q = QUALITY[this.quality]
    this.renderer.setPixelRatio(pixelRatio(q, this.maxRatio))
    this.bloom.enabled = q.bloom
    this.resize()
    this.shadowDirty = true
  }

  resize() {
    const w = this.stage.clientWidth
    const h = this.stage.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(w, h)
    this.labels.setSize(w, h)
    this.fitCamera()
  }

  dispose() {
    this.disposed = true
    this.renderer.setAnimationLoop(null)
    this.visibility.disconnect()
    this.resizeObserver.disconnect()
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove)
    this.renderer.domElement.removeEventListener('click', this.onClick)
    this.clear()
    this.controls.dispose()
    this.composer.dispose?.()
    this.scene.environment?.dispose()
    this.pmrem.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.labels.domElement.remove()
  }
}
