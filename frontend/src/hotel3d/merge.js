/* Many small meshes cost one draw call each, every frame (and again for the
   shadows). A room from the Blender file has ~24 of them, the gardens a few
   hundred. mergeByMaterial() bakes a still group into one mesh per material:
   it looks the same and draws in a handful of calls. */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/* The models are compressed: positions and normals are stored as small
   integers. Moving them would write the moved values back into those
   integers and squash the shape, so each part is first unpacked to floats. */
function unpacked(geometry) {
  const g = new THREE.BufferGeometry()
  for (const [name, a] of Object.entries(geometry.attributes)) {
    const out = new Float32Array(a.count * a.itemSize)
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c)
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize))
  }
  if (geometry.index) g.setIndex(Array.from(geometry.index.array))
  return g
}

export function mergeByMaterial(root) {
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert()
  const buckets = new Map()
  const keep = []
  root.traverse((o) => {
    if (!o.isMesh) return
    // only plain meshes with one material can be merged
    if (Array.isArray(o.material) || o.isInstancedMesh || o.isSkinnedMesh || o.morphTargetInfluences) {
      keep.push(o)
      return
    }
    const g = o.geometry
    const key = `${o.material.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 'i' : 'n'}`
    if (!buckets.has(key)) buckets.set(key, { material: o.material, parts: [], cast: false, receive: false })
    const bucket = buckets.get(key)
    bucket.parts.push(unpacked(g).applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, o.matrixWorld)))
    bucket.cast ||= o.castShadow
    bucket.receive ||= o.receiveShadow
  })

  const merged = new THREE.Group()
  merged.name = root.name
  for (const { material, parts, cast, receive } of buckets.values()) {
    const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, false)
    if (!geometry) {                                         // could not merge: keep the pieces
      for (const p of parts) merged.add(new THREE.Mesh(p, material))
      continue
    }
    if (parts.length > 1) parts.forEach((p) => p.dispose())
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    merged.add(mesh)
  }
  for (const o of keep) {
    const copy = o.clone()
    copy.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, o.parent.matrixWorld))
    merged.add(copy)
  }
  return merged
}
