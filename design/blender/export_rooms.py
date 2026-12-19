"""Export the hotel room modules from the hotel .blend as glTF files for the web.

Run:
  blender --background --disable-autoexec <hotel.blend> --python export_rooms.py -- <output folder>

Writes dbl.glb, twin.glb, sgl.glb, tpl.glb and base.glb. Every room is centred on x/y with its floor
slab at z = 0, so the app can stack rooms (height ROOM_HEIGHT) and place them side by side.
SGL is made from the DBL room (narrower bed, one pillow); TPL from the TWIN room (a third bed).
Every room gets extra decor (see decorate) and softly rounded edges. Meshes are joined per material\nso each room is a handful of draw calls.
"""
import math
import os
import random
import re
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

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


def material(name, color, rough=0.8, metal=0.0, emission=None, strength=3.0):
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
        bsdf.inputs["Emission Strength"].default_value = strength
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


def cylinder(name, r1, r2, height, loc, mat, segments=24, rot=(0, 0, 0)):
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=r1, radius2=r2, depth=height)
    return mesh_object(name, build, loc, mat, rot)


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

# ---- Ground floor and roof: lobby with reception, bar, fireside lounge, roof terrace ----
SHELL_PARTS = {"Cove strip", "Front fascia", "Inner plaster left", "Left cutaway wall", "Navy slab", "Oak floor",
               "Floorboard seam", "Rear left column", "Rear right column", "Rear wall", "Room ceiling", "Window",
               "Window frame", "Window mullion", "Distant window glow"}
lobby = clone(dbl)
for o in [o for o in lobby if base_name(o) not in SHELL_PARTS]:
    lobby.remove(o)
    bpy.data.objects.remove(o)
bar = clone(lobby)
lounge = clone(lobby)


def palette():
    return dict(
        brass=material("Decor brass", (0.78, 0.6, 0.32), rough=0.3, metal=1.0),
        walnut=material("Walnut", (0.28, 0.16, 0.09), rough=0.55),
        lacquer=material("Navy lacquer", (0.05, 0.09, 0.17), rough=0.3),
        marble=material("Marble", (0.74, 0.7, 0.64), rough=0.18),
        boucle=material("Boucle cream", (0.88, 0.84, 0.77), rough=1.0),
        sage=material("Sage velvet", (0.45, 0.53, 0.4), rough=0.7),
        terracotta=material("Terracotta velvet", (0.62, 0.3, 0.18), rough=0.7),
        ochre=material("Ochre velvet", (0.78, 0.56, 0.24), rough=0.7),
        navy_book=material("Navy cloth", (0.1, 0.16, 0.28), rough=0.8),
        canvas=material("Canvas", (0.93, 0.89, 0.8), rough=0.9),
        ceramic=material("White ceramic", (0.95, 0.94, 0.9), rough=0.25),
        graphite=material("Graphite", (0.12, 0.12, 0.13), rough=0.4, metal=0.6),
        rust=material("Rust wool", (0.5, 0.27, 0.18), rough=1.0),
        teak=material("Teak deck", (0.42, 0.26, 0.14), rough=0.7),
        foliage=bpy.data.materials["Olive foliage"],
        shade=bpy.data.materials["Luminous shade"],
        amber=material("Amber bottle", (0.55, 0.28, 0.07), rough=0.15, emission=(1.0, 0.55, 0.15), strength=1.2),
        green=material("Green bottle", (0.12, 0.3, 0.16), rough=0.15),
        fire=material("Fire", (1.0, 0.5, 0.15), emission=(1.0, 0.42, 0.08), strength=8.0),
    )


def pendant(objs, m, x, y, z, r=0.13):
    objs.append(cylinder("Pendant rod", 0.006, 0.006, 2.34 - z, (x, y, (2.34 + z) / 2), m["brass"], 6))
    objs.append(sphere("Pendant globe", r, (x, y, z), m["shade"]))


def plant(objs, m, x, y, scale=1.0):
    objs.append(cylinder("Planter", 0.2 * scale, 0.16 * scale, 0.45 * scale, (x, y, FLOOR + 0.225 * scale), m["ceramic"]))
    for dx, dy, dz, r in ((0, 0, 0.75, 0.26), (0.14, -0.06, 0.98, 0.2), (-0.12, 0.08, 1.05, 0.22), (0.02, 0.02, 1.25, 0.17)):
        objs.append(sphere("Foliage", r * scale, (x + dx * scale, y + dy * scale, FLOOR + dz * scale), m["foliage"]))


def sofa(objs, m, cx, cy, width, fabric, pillows):
    objs.append(box("Sofa seat", (width, 0.78, 0.3), (cx, cy, FLOOR + 0.22), fabric))
    objs.append(box("Sofa back", (width, 0.2, 0.5), (cx, cy + 0.32, FLOOR + 0.55), fabric))
    for dx in (-width / 2 + 0.08, width / 2 - 0.08):
        objs.append(box("Sofa arm", (0.16, 0.78, 0.46), (cx + dx, cy, FLOOR + 0.36), fabric))
    for i, mat in enumerate(pillows):
        x = cx - width / 2 + 0.4 + i * (width - 0.8) / max(1, len(pillows) - 1)
        objs.append(box("Sofa pillow", (0.36, 0.12, 0.32), (x, cy + 0.17, FLOOR + 0.55), mat, (-0.25, 0, 0)))


def build_lobby(objs):
    m = palette()
    add = objs.append
    add(box("Marble floor", (4.95, 3.4, 0.012), (0, 0, FLOOR + 0.006), m["marble"]))
    add(cylinder("Round rug", 1.0, 1.0, 0.014, (-1.3, -0.15, FLOOR + 0.018), m["rust"], 40))
    # Reception desk with fluted front, marble top and a brass band, walnut slats behind it
    add(box("Reception body", (1.8, 0.55, 1.0), (1.35, 0.55, FLOOR + 0.5), m["lacquer"]))
    add(box("Reception top", (1.92, 0.66, 0.05), (1.35, 0.55, FLOOR + 1.025), m["marble"]))
    add(box("Reception band", (1.82, 0.02, 0.04), (1.35, 0.265, FLOOR + 0.86), m["brass"]))
    for i in range(11):
        add(box("Fluting", (0.07, 0.03, 0.72), (0.55 + i * 0.16, 0.265, FLOOR + 0.42), m["walnut"]))
    add(box("Desk lamp foot", (0.12, 0.12, 0.02), (0.65, 0.65, FLOOR + 1.06), m["brass"]))
    add(cylinder("Desk lamp stem", 0.01, 0.01, 0.3, (0.65, 0.65, FLOOR + 1.21), m["brass"], 6))
    add(cylinder("Desk lampshade", 0.12, 0.08, 0.12, (0.65, 0.65, FLOOR + 1.4), m["shade"]))
    add(sphere("Reception bell", 0.04, (1.95, 0.42, FLOOR + 1.07), m["brass"]))
    for i in range(14):
        add(box("Wall slat", (0.08, 0.04, 2.0), (0.4 + i * 0.145, 1.6, FLOOR + 1.0), m["walnut"]))
    add(cylinder("Crest", 0.3, 0.3, 0.025, (1.35, 1.56, FLOOR + 1.55), m["brass"], 40, (math.pi / 2, 0, 0)))
    add(cylinder("Crest inner", 0.22, 0.22, 0.03, (1.35, 1.55, FLOOR + 1.55), m["lacquer"], 40, (math.pi / 2, 0, 0)))
    for x in (0.9, 1.8):
        pendant(objs, m, x, 0.5, 1.9, 0.09)
    # Seating around a marble coffee table
    sofa(objs, m, -1.3, 0.85, 1.7, m["sage"], (m["ochre"], m["terracotta"]))
    add(cylinder("Coffee table", 0.42, 0.42, 0.04, (-1.3, -0.15, FLOOR + 0.4), m["marble"], 40))
    add(cylinder("Table foot", 0.09, 0.14, 0.38, (-1.3, -0.15, FLOOR + 0.19), m["walnut"]))
    add(box("Coffee book", (0.26, 0.18, 0.04), (-1.4, -0.12, FLOOR + 0.44), m["navy_book"], (0, 0, 0.3)))
    add(cylinder("Bowl", 0.1, 0.06, 0.06, (-1.12, -0.25, FLOOR + 0.45), m["brass"]))
    pendant(objs, m, -1.3, -0.15, 1.75, 0.2)
    plant(objs, m, -2.15, -1.25, 1.15)
    # Luggage trolley with suitcases
    add(box("Trolley base", (0.7, 0.42, 0.04), (0.35, -1.15, FLOOR + 0.14), m["brass"]))
    for dx in (-0.33, 0.33):
        add(cylinder("Trolley pole", 0.015, 0.015, 1.1, (0.35 + dx, -1.15, FLOOR + 0.69), m["brass"], 8))
    add(box("Trolley bar", (0.7, 0.03, 0.03), (0.35, -1.15, FLOOR + 1.24), m["brass"]))
    add(box("Suitcase", (0.5, 0.28, 0.36), (0.33, -1.15, FLOOR + 0.34), m["terracotta"]))
    add(box("Suitcase", (0.4, 0.24, 0.26), (0.36, -1.15, FLOOR + 0.65), m["navy_book"]))
    add(box("Hatbox", (0.24, 0.24, 0.14), (0.3, -1.15, FLOOR + 0.85), m["ochre"]))


def build_bar(objs):
    m = palette()
    add = objs.append
    add(box("Herringbone floor", (4.95, 3.4, 0.012), (0, 0, FLOOR + 0.006), m["walnut"]))
    add(box("Bar body", (3.3, 0.55, 1.02), (-0.3, 0.3, FLOOR + 0.51), m["lacquer"]))
    add(box("Bar top", (3.42, 0.64, 0.05), (-0.3, 0.3, FLOOR + 1.045), m["marble"]))
    add(box("Foot rail", (3.3, 0.03, 0.03), (-0.3, -0.02, FLOOR + 0.2), m["brass"]))
    for i in range(20):
        add(box("Fluting", (0.07, 0.03, 0.78), (-1.85 + i * 0.163, 0.015, FLOOR + 0.48), m["walnut"]))
    for x in (-1.6, -0.75, 0.1, 0.95):
        add(cylinder("Stool base", 0.16, 0.16, 0.02, (x, -0.45, FLOOR + 0.01), m["brass"]))
        add(cylinder("Stool pole", 0.022, 0.022, 0.7, (x, -0.45, FLOOR + 0.36), m["brass"], 8))
        add(cylinder("Stool seat", 0.18, 0.17, 0.08, (x, -0.45, FLOOR + 0.74), m["terracotta"]))
    for x in (-1.3, -0.2):
        add(cylinder("Glass", 0.035, 0.03, 0.12, (x, 0.2, FLOOR + 1.13), m["ceramic"], 12))
    # Back bar: three glowing shelves of bottles
    rng = random.Random(4)
    for k, z in enumerate((1.2, 1.6, 2.0)):
        add(box("Shelf", (3.6, 0.26, 0.035), (-0.3, 1.52, z), m["walnut"]))
        add(box("Shelf light", (3.5, 0.02, 0.012), (-0.3, 1.42, z - 0.025), m["shade"]))
        x = -2.0
        while x < 1.4:
            h = rng.uniform(0.18, 0.3)
            mat = m["amber"] if rng.random() < 0.6 else m["green"]
            add(cylinder("Bottle", 0.04, 0.04, h, (x, 1.52, z + 0.0175 + h / 2), mat, 10))
            x += rng.uniform(0.1, 0.17)
    add(box("Back counter", (3.6, 0.4, 0.85), (-0.3, 1.45, FLOOR + 0.425), m["walnut"]))
    for x in (-1.3, -0.3, 0.7):
        pendant(objs, m, x, 0.3, 1.8, 0.11)
    plant(objs, m, 2.05, 0.9, 1.2)
    add(cylinder("Bistro table", 0.3, 0.3, 0.03, (1.9, -0.8, FLOOR + 0.72), m["marble"], 32))
    add(cylinder("Bistro foot", 0.025, 0.025, 0.7, (1.9, -0.8, FLOOR + 0.36), m["brass"], 8))
    add(cylinder("Candle", 0.03, 0.03, 0.08, (1.9, -0.8, FLOOR + 0.78), m["shade"], 10))


def build_lounge(objs):
    m = palette()
    add = objs.append
    add(box("Herringbone floor", (4.95, 3.4, 0.012), (0, 0, FLOOR + 0.006), m["walnut"]))
    add(box("Rug", (2.4, 1.6, 0.014), (0, -0.2, FLOOR + 0.018), m["rust"]))
    # Fireplace with a mantel and a round brass mirror
    add(box("Fireplace", (1.5, 0.36, 1.1), (0, 1.48, FLOOR + 0.55), m["marble"]))
    add(box("Firebox", (0.82, 0.06, 0.52), (0, 1.29, FLOOR + 0.36), m["graphite"]))
    add(box("Mantel", (1.75, 0.44, 0.07), (0, 1.44, FLOOR + 1.14), m["walnut"]))
    for dx in (-0.18, 0.0, 0.18):
        add(cylinder("Log", 0.05, 0.05, 0.5, (dx * 0.6, 1.33, FLOOR + 0.16 + abs(dx) * 0.2), m["walnut"], 10, (0, math.pi / 2, 0.3 * dx)))
    for dx, h in ((-0.15, 0.22), (0.0, 0.3), (0.16, 0.2)):
        add(cylinder("Flame", 0.07, 0.0, h, (dx, 1.3, FLOOR + 0.22 + h / 2), m["fire"], 10))
    add(cylinder("Mirror frame", 0.42, 0.42, 0.03, (0, 1.6, FLOOR + 1.68), m["brass"], 48, (math.pi / 2, 0, 0)))
    add(cylinder("Mirror", 0.37, 0.37, 0.035, (0, 1.59, FLOOR + 1.68), m["ceramic"], 48, (math.pi / 2, 0, 0)))
    for dx in (-0.65, 0.65):
        add(cylinder("Candlestick", 0.025, 0.035, 0.25, (dx, 1.4, FLOOR + 1.3), m["brass"], 10))
        add(cylinder("Candle", 0.02, 0.02, 0.08, (dx, 1.4, FLOOR + 1.47), m["shade"], 8))
    # Two bookcases full of books
    rng = random.Random(9)
    covers = [m["navy_book"], m["terracotta"], m["ochre"], m["sage"], m["canvas"], m["rust"]]
    for cx in (-1.75, 1.75):
        add(box("Bookcase", (1.2, 0.34, 1.95), (cx, 1.5, FLOOR + 0.975), m["walnut"]))
        for z in (0.35, 0.75, 1.15, 1.55):
            x = cx - 0.52
            while x < cx + 0.5:
                w, h = rng.uniform(0.04, 0.07), rng.uniform(0.24, 0.32)
                add(box("Book", (w, 0.24, h), (x, 1.32, FLOOR + z + h / 2), rng.choice(covers), (0, rng.uniform(-0.05, 0.05), 0)))
                x += w + 0.008
    # Two velvet armchairs turned toward the fire
    for cx, angle, fabric in ((-0.95, -0.6, m["sage"]), (0.95, 0.6, m["ochre"])):
        parts = [
            box("Armchair seat", (0.72, 0.72, 0.2), (0, 0, FLOOR + 0.22), fabric),
            box("Armchair back", (0.72, 0.16, 0.6), (0, -0.3, FLOOR + 0.6), fabric),
            box("Armchair arm", (0.14, 0.7, 0.3), (-0.33, 0, FLOOR + 0.42), fabric),
            box("Armchair arm", (0.14, 0.7, 0.3), (0.33, 0, FLOOR + 0.42), fabric),
            box("Armchair pillow", (0.34, 0.1, 0.28), (0, -0.2, FLOOR + 0.5), m["boucle"], (-0.25, 0, 0)),
        ]
        for p in parts:
            p.location = Vector((cx, -0.35, 0)) + Matrix.Rotation(angle, 3, "Z") @ p.location
            p.rotation_euler.z += angle
        objs.extend(parts)
    add(cylinder("Side table", 0.22, 0.22, 0.03, (0, -0.75, FLOOR + 0.5), m["marble"], 32))
    add(cylinder("Side foot", 0.04, 0.08, 0.48, (0, -0.75, FLOOR + 0.24), m["walnut"]))
    add(cylinder("Teacup", 0.04, 0.03, 0.05, (0.05, -0.72, FLOOR + 0.54), m["ceramic"], 12))
    pendant(objs, m, 0, -0.3, 1.8, 0.16)
    plant(objs, m, -2.2, -1.2, 1.1)


def build_roof():
    m = palette()
    objs = []
    add = objs.append
    top = 2.5
    for i in range(20):
        add(box("Deck plank", (0.25, 3.7, 0.035), (-2.6 + i * 0.2737, 0, top + 0.018), m["teak"]))
    for x in (-2.62, -1.31, 0, 1.31, 2.62):
        add(box("Rail post", (0.035, 0.035, 0.55), (x, -1.83, top + 0.31), m["brass"]))
    add(box("Rail", (5.3, 0.035, 0.035), (0, -1.83, top + 0.6), m["brass"]))
    add(box("Rail", (5.3, 0.02, 0.02), (0, -1.83, top + 0.32), m["brass"]))
    # String lights hanging between the posts
    for x0 in (-2.62, -1.31, 0, 1.31):
        for k in range(1, 6):
            t = k / 6
            add(sphere("String bulb", 0.03, (x0 + 1.31 * t, -1.83, top + 0.95 - 0.22 * math.sin(math.pi * t)), m["shade"]))
        add(box("String post", (0.03, 0.03, 0.42), (x0, -1.83, top + 0.79), m["graphite"]))
    add(box("String post", (0.03, 0.03, 0.42), (2.62, -1.83, top + 0.79), m["graphite"]))
    # Planters with shrubs along the back, one olive tree
    for x in (-1.75, 0, 1.75):
        add(box("Planter", (1.3, 0.42, 0.42), (x, 1.55, top + 0.25), m["walnut"]))
        for dx in (-0.4, -0.05, 0.32):
            add(sphere("Shrub", 0.2, (x + dx, 1.55, top + 0.58), m["foliage"]))
    add(cylinder("Tree trunk", 0.04, 0.03, 0.8, (2.1, 1.0, top + 0.6), m["walnut"], 8))
    add(cylinder("Tree pot", 0.22, 0.18, 0.4, (2.1, 1.0, top + 0.22), m["ceramic"]))
    for dx, dz, r in ((0, 1.15, 0.32), (0.18, 1.0, 0.22), (-0.16, 1.05, 0.24)):
        add(sphere("Crown", r, (2.1 + dx, 1.0, top + dz), m["foliage"]))
    # Two loungers and a parasol
    for x in (-1.6, -0.75):
        add(box("Lounger frame", (0.6, 1.5, 0.08), (x, 0.1, top + 0.2), m["teak"]))
        add(box("Lounger pad", (0.56, 1.0, 0.06), (x, -0.12, top + 0.27), m["boucle"]))
        add(box("Lounger back", (0.56, 0.55, 0.06), (x, 0.72, top + 0.42), m["boucle"], (0.75, 0, 0)))
        add(box("Towel", (0.5, 0.3, 0.02), (x, -0.4, top + 0.31), m["terracotta"] if x < -1 else m["ochre"]))
    add(cylinder("Parasol pole", 0.02, 0.02, 1.7, (0.35, 0.2, top + 0.85), m["brass"], 8))
    add(cylinder("Parasol", 1.0, 0.03, 0.32, (0.35, 0.2, top + 1.75), m["canvas"], 16))
    add(cylinder("Side table", 0.2, 0.2, 0.03, (-0.15, -0.6, top + 0.45), m["marble"], 24))
    add(cylinder("Side foot", 0.03, 0.03, 0.42, (-0.15, -0.6, top + 0.23), m["brass"], 8))
    add(cylinder("Glass", 0.035, 0.03, 0.12, (-0.1, -0.6, top + 0.52), m["amber"], 12))
    return objs


build_lobby(lobby)
build_bar(bar)
build_lounge(lounge)
roof = build_roof()

for room in (dbl, twin, sgl, tpl):
    decorate(room)
for objs, name in ((dbl, "dbl"), (twin, "twin"), (sgl, "sgl"), (tpl, "tpl"), (base, "base"),
                   (lobby, "lobby"), (bar, "bar"), (lounge, "lounge"), (roof, "roof")):
    soften(objs)
    export(join_by_material(objs, name.upper()), name)
