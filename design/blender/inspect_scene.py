"""Print what is inside a .blend file: collections, objects, sizes, materials, lights, animation.

Run: blender --background <file.blend> --python inspect_scene.py
"""
import bpy

scene = bpy.context.scene
print("=== SCENE", scene.name, "frames", scene.frame_start, "-", scene.frame_end,
      "engine", scene.render.engine, "camera", scene.camera.name if scene.camera else None)

def walk(coll, depth=0):
    print("  " * depth + f"[collection] {coll.name} ({len(coll.objects)} objects)")
    for child in coll.children:
        walk(child, depth + 1)

walk(scene.collection)

print("=== OBJECTS")
for obj in sorted(scene.objects, key=lambda o: (o.parent.name if o.parent else "", o.name)):
    dims = tuple(round(v, 2) for v in obj.dimensions)
    loc = tuple(round(v, 2) for v in obj.matrix_world.translation)
    mats = [s.material.name for s in getattr(obj, "material_slots", []) if s.material]
    anim = bool(obj.animation_data and obj.animation_data.action)
    extra = ""
    if obj.type == "MESH":
        extra = f" verts={len(obj.data.vertices)}"
    if obj.type == "LIGHT":
        extra = f" light={obj.data.type} energy={obj.data.energy} color={tuple(round(c, 2) for c in obj.data.color)}"
    print(f"{obj.name!r} type={obj.type} parent={obj.parent.name if obj.parent else None} "
          f"colls={[c.name for c in obj.users_collection]} loc={loc} dims={dims}{extra} "
          f"mats={mats} animated={anim}")

print("=== MATERIALS")
for mat in bpy.data.materials:
    if not mat.users:
        continue
    info = ""
    if mat.use_nodes:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            col = tuple(round(v, 2) for v in bsdf.inputs["Base Color"].default_value)
            em = bsdf.inputs.get("Emission Strength")
            info = f" base={col} emission={round(em.default_value, 2) if em else None}"
        kinds = sorted({n.type for n in mat.node_tree.nodes})
        info += f" nodes={kinds}"
    print(f"{mat.name!r} users={mat.users}{info}")
