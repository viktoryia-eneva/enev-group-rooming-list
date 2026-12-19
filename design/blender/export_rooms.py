"""Export the hotel room modules from the hotel .blend as glTF files for the web.

Run:
  blender --background --disable-autoexec <hotel.blend> --python export_rooms.py -- <output folder>

Writes dbl.glb, twin.glb, sgl.glb, tpl.glb and base.glb. Every room is centred on x/y with its floor
slab at z = 0, so the app can stack rooms (height ROOM_HEIGHT) and place them side by side.
SGL is made from the DBL room (narrower bed, one pillow); TPL from the TWIN room (a third bed).
Meshes are joined per material so each room is a handful of draw calls.
"""
import os
import re
import sys

import bpy
from mathutils import Vector

out_dir = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "."
os.makedirs(out_dir, exist_ok=True)

scene = bpy.context.scene
scene.frame_set(scene.frame_end)          # every floor in its final place
view_layer = bpy.context.view_layer
collection = scene.collection

BED_PARTS = {"Bed frame", "Mattress", "Duvet", "Folded throw", "Upholstered headboard", "Pillow"}
NIGHTSTAND = {"Oak nightstand", "Drawer", "Brass handle", "Lamp base", "Lamp stem", "Lampshade", "Bedside warm light"}


def base_name(obj):
    return re.sub(r"\.\d+$", "", obj.name)


def descendants(obj):
    for child in obj.children:
        yield child
        yield from descendants(child)


def detach(root):
    """Return the room's objects in world space, no longer parented, with their animation removed."""
    objs = list(descendants(root))
    world = {o: o.matrix_world.copy() for o in objs}
    for o in objs:
        o.parent = None
        o.matrix_world = world[o]
        o.animation_data_clear()
    return objs


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs if o.type == "MESH" for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    return lo, hi


def shift(objs, offset):
    for o in objs:
        o.location += offset


def normalize(objs):
    lo, hi = bounds(objs)
    offset = Vector(((lo.x + hi.x) / -2, (lo.y + hi.y) / -2, -lo.z))
    shift(objs, offset)
    return offset


def clone(objs):
    copies = []
    for o in objs:
        c = o.copy()
        if c.data is not None:
            c.data = c.data.copy()
        collection.objects.link(c)
        copies.append(c)
    return copies


def join_by_material(objs, label):
    meshes = [o for o in objs if o.type == "MESH"]
    others = [o for o in objs if o.type != "MESH"]
    groups = {}
    for o in meshes:
        mat = o.material_slots[0].material.name if o.material_slots and o.material_slots[0].material else "none"
        groups.setdefault(mat, []).append(o)
    joined = []
    for mat, group in groups.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in group:
            o.select_set(True)
        view_layer.objects.active = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        group[0].name = f"{label} · {mat}"
        joined.append(group[0])
    return joined + others


def export(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    path = os.path.join(out_dir, f"{name}.glb")
    bpy.ops.export_scene.gltf(
        filepath=path, use_selection=True, export_format="GLB", export_apply=True,
        export_lights=True, export_yup=True, export_cameras=False, export_animations=False,
    )
    print(f"EXPORTED {path} ({os.path.getsize(path)} bytes, {len(objs)} objects)")


# ---- Source rooms ----
dbl = detach(bpy.data.objects["Floor 1"])
twin = detach(bpy.data.objects["Floor 2"])
floor1_offset = normalize(dbl)
normalize(twin)
lo, hi = bounds(dbl)
print(f"ROOM SIZE x={hi.x - lo.x:.3f} y={hi.y - lo.y:.3f} z={hi.z - lo.z:.3f}")

# Floors in the source file sit 2.34 apart; that is the stacking height.
ROOM_HEIGHT = bpy.data.objects["Floor 2"].matrix_world.translation.z - bpy.data.objects["Floor 1"].matrix_world.translation.z
print(f"ROOM HEIGHT {ROOM_HEIGHT:.3f}")

# ---- SGL from DBL: one narrow bed, one pillow ----
sgl = clone(dbl)
pillows = sorted((o for o in sgl if base_name(o) == "Pillow"), key=lambda o: o.location.x)
for extra in pillows[1:]:
    sgl.remove(extra)
    bpy.data.objects.remove(extra)
pillows[0].location.x = 0
for o in sgl:
    if base_name(o) in BED_PARTS - {"Pillow"}:
        o.scale.x *= 0.55
        o.location.x *= 0.55

# ---- TPL from TWIN: beds spread apart, a third bed in the middle, nightstand to the right wall ----
tpl = clone(twin)
beds = [o for o in tpl if base_name(o) in BED_PARTS]
left = [o for o in beds if o.location.x < 0]
right = [o for o in beds if o.location.x > 0]
middle = clone(right)
tpl += middle
shift(left, Vector((-0.72, 0, 0)))
shift(right, Vector((0.72, 0, 0)))
for o in middle:
    o.location.x -= 0.85                      # right bed sits at x = 0.85 in the TWIN room
for o in tpl:
    if base_name(o) in NIGHTSTAND:
        o.location.x += 2.32

# ---- Base: foundation and the gold entrance strip, in the same frame as the DBL room ----
base = [bpy.data.objects["Foundation"], bpy.data.objects["Gold entrance strip"]]
for o in base:
    o.animation_data_clear()
shift(base, floor1_offset)

for objs, name in ((dbl, "dbl"), (twin, "twin"), (sgl, "sgl"), (tpl, "tpl"), (base, "base")):
    export(join_by_material(objs, name.upper()), name)
