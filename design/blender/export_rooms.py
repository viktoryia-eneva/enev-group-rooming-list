"""Export the hotel room modules from the hotel .blend as glTF files for the web.

Run:
  blender --background --disable-autoexec <hotel.blend> --python export_rooms.py -- <output folder>

Writes dbl.glb, twin.glb, sgl.glb, tpl.glb and base.glb. Every room is centred on x/y with its floor
slab at z = 0, so the app can stack rooms (height ROOM_HEIGHT) and place them side by side.
SGL is made from the DBL room (narrower bed, one pillow); TPL from the TWIN room (a third bed).
Every room gets extra decor (see decorate) and softly rounded edges. Meshes are joined per material\nso each room is a handful of draw calls.
"""
import os
import re
import sys

import bmesh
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
    view_layer.update()                    # moved objects only get fresh world matrices after an update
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


# ---- Decor: the source rooms are sparse, so every room gets curtains, art, cushions, books;
#      rooms with free space get an armchair and a floor lamp; rooms with a desk get a chair. ----
FLOOR = 0.29          # top of the oak floor (room coordinates: slab bottom at z = 0, front at -y)
_materials = {}


def material(name, color, rough=0.8, metal=0.0, emission=None):
    if name in _materials:
        return _materials[name]
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = 3.0
    _materials[name] = mat
    return mat


def mesh_object(name, mesh_builder, loc, mat, rot=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    mesh_builder(bm)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def box(name, size, loc, mat, rot=(0, 0, 0)):
    def build(bm):
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return mesh_object(name, build, loc, mat, rot)


def cylinder(name, r1, r2, height, loc, mat, segments=24):
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=r1, radius2=r2, depth=height)
    return mesh_object(name, build, loc, mat)


def sphere(name, radius, loc, mat):
    def build(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=radius)
    return mesh_object(name, build, loc, mat)


def span(objs, base):
    """Bounds of the objects with this base name: (min Vector, max Vector) or None."""
    found = [o for o in objs if base_name(o) == base and o.type == "MESH"]
    return bounds(found) if found else None


def decorate(objs):
    brass = material("Decor brass", (0.78, 0.6, 0.32), rough=0.3, metal=1.0)
    drape = material("Linen drape", (0.8, 0.7, 0.56), rough=0.95)
    walnut = material("Walnut", (0.28, 0.16, 0.09), rough=0.55)
    oak = material("Decor oak", (0.62, 0.42, 0.24), rough=0.6)
    canvas = material("Canvas", (0.93, 0.89, 0.8), rough=0.9)
    terracotta = material("Terracotta velvet", (0.62, 0.3, 0.18), rough=0.7)
    ochre = material("Ochre velvet", (0.78, 0.56, 0.24), rough=0.7)
    sage = material("Sage velvet", (0.45, 0.53, 0.4), rough=0.7)
    boucle = material("Boucle cream", (0.88, 0.84, 0.77), rough=1.0)
    navy_book = material("Navy cloth", (0.1, 0.16, 0.28), rough=0.8)
    ceramic = material("White ceramic", (0.95, 0.94, 0.9), rough=0.25)
    graphite = material("Graphite", (0.12, 0.12, 0.13), rough=0.4, metal=0.6)
    shade = bpy.data.materials.get("Luminous shade")
    new = []
    add = new.append

    # Curtains with pleats and a brass rail in front of the windows
    add(box("Curtain rail", (4.9, 0.03, 0.03), (0, 1.5, 2.27), brass))
    for xc, width in ((-2.27, 0.36), (0.0, 0.42), (2.27, 0.36)):
        pleats = 4
        for i in range(pleats):
            x = xc - width / 2 + (i + 0.5) * width / pleats
            add(box("Curtain", (width / pleats * 1.2, 0.05, 1.95), (x, 1.5 + (0.03 if i % 2 else -0.02), FLOOR + 0.98), drape))

    # Framed abstract art on the left wall
    add(box("Art frame", (0.04, 1.1, 0.78), (-2.47, 0.35, 1.45), walnut))
    add(box("Art canvas", (0.02, 1.0, 0.68), (-2.445, 0.35, 1.45), canvas))
    add(box("Art shape", (0.015, 0.42, 0.5), (-2.432, 0.17, 1.42), terracotta))
    add(box("Art shape", (0.015, 0.3, 0.3), (-2.43, 0.58, 1.56), sage))
    add(box("Art line", (0.012, 0.85, 0.015), (-2.428, 0.35, 1.22), brass))

    # Accent cushions in front of every pillow
    accents = (terracotta, ochre, sage)
    for i, pillow in enumerate(sorted((o for o in objs if base_name(o) == "Pillow"), key=lambda o: o.location.x)):
        lo, hi = bounds([pillow])
        width = min(0.5, (hi.x - lo.x) * 0.62)
        add(box("Accent cushion", (width, 0.12, 0.3), ((lo.x + hi.x) / 2, lo.y - 0.02, hi.z + 0.06), accents[i % 3], (-0.3, 0, 0)))

    # Books and a small vase of flowers on every nightstand
    for stand in (o for o in objs if base_name(o) == "Oak nightstand"):
        lo, hi = bounds([stand])
        cx, top = (lo.x + hi.x) / 2, hi.z
        for j, (mat, w) in enumerate(((navy_book, 0.2), (terracotta, 0.18), (canvas, 0.17))):
            add(box("Book", (w, 0.14, 0.035), (cx + 0.12, lo.y + 0.11, top + 0.018 + j * 0.035), mat, (0, 0, 0.08 * (j - 1))))
        add(cylinder("Vase", 0.04, 0.03, 0.13, (cx - 0.13, lo.y + 0.11, top + 0.065), ceramic))
        for k, (dx, dz) in enumerate(((-0.02, 0.16), (0.02, 0.17), (0.0, 0.19))):
            add(sphere("Flower", 0.03, (cx - 0.13 + dx, lo.y + 0.11, top + dz), ceramic if k else canvas))

    # Armchair and a floor lamp, only where the left side is free
    beds = span(objs, "Bed frame")
    if beds and beds[0].x > -1.55:
        cx, cy = -2.0, -0.05
        for dx in (-0.3, 0.3):
            for dy in (-0.31, 0.31):
                add(box("Chair leg", (0.04, 0.04, 0.12), (cx + dx, cy + dy, FLOOR + 0.06), oak))
        add(box("Armchair seat", (0.7, 0.72, 0.18), (cx, cy, FLOOR + 0.21), boucle))
        add(box("Armchair cushion", (0.54, 0.6, 0.1), (cx + 0.05, cy, FLOOR + 0.35), boucle))
        add(box("Armchair back", (0.16, 0.72, 0.52), (cx - 0.28, cy, FLOOR + 0.5), boucle))
        for dy in (-0.36, 0.36):
            add(box("Armchair arm", (0.62, 0.12, 0.26), (cx + 0.02, cy + dy, FLOOR + 0.4), boucle))
        add(box("Armchair pillow", (0.1, 0.34, 0.3), (cx - 0.15, cy, FLOOR + 0.55), ochre, (0, 0.25, 0)))
        lx, ly = -2.25, 0.55
        add(cylinder("Lamp foot", 0.13, 0.13, 0.03, (lx, ly, FLOOR + 0.015), brass))
        add(cylinder("Lamp pole", 0.012, 0.012, 1.3, (lx, ly, FLOOR + 0.68), brass, 8))
        add(cylinder("Floor lampshade", 0.19, 0.15, 0.26, (lx, ly, FLOOR + 1.42), shade))

    # A chair and a closed laptop at the desk
    desk = span(objs, "Desk")
    if desk:
        dlo, dhi = desk
        dx = (dlo.x + dhi.x) / 2
        add(box("Laptop", (0.32, 0.22, 0.02), (dx, (dlo.y + dhi.y) / 2, dhi.z + 0.01), graphite))
        for ox in (-0.18, 0.18):
            for oy in (-0.18, 0.18):
                add(box("Chair leg", (0.035, 0.035, 0.45), (dx + ox, dlo.y - 0.38 + oy, FLOOR + 0.225), oak))
        add(box("Desk chair seat", (0.46, 0.46, 0.07), (dx, dlo.y - 0.38, FLOOR + 0.48), boucle))
        add(box("Desk chair back", (0.46, 0.06, 0.42), (dx, dlo.y - 0.6, FLOOR + 0.74), oak))

    objs.extend(new)


def soften(objs):
    """Small rounded edges catch the light, so boxes stop looking like boxes."""
    for o in objs:
        if o.type != "MESH":
            continue
        smallest = min(o.dimensions) if min(o.dimensions) > 0 else 0
        if smallest < 0.03:
            continue
        for poly in o.data.polygons:
            poly.use_smooth = True
        mod = o.modifiers.new("Soft edges", "BEVEL")
        mod.width = min(0.02, smallest * 0.2)
        mod.segments = 3
        mod.limit_method = "ANGLE"
        mod.harden_normals = True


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

for room in (dbl, twin, sgl, tpl):
    decorate(room)
for objs, name in ((dbl, "dbl"), (twin, "twin"), (sgl, "sgl"), (tpl, "tpl"), (base, "base")):
    soften(objs)
    export(join_by_material(objs, name.upper()), name)
