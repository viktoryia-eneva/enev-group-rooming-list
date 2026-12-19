"""Short summary per floor of the hotel .blend: object kinds, bounds, lights, materials, animation keys.

Run: blender --background <file.blend> --python summarize_floors.py
"""
import re
from collections import Counter

import bpy
from mathutils import Vector

scene = bpy.context.scene


def descendants(obj):
    for child in obj.children:
        yield child
        yield from descendants(child)


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs if o.type == "MESH" for c in o.bound_box]
    if not pts:
        return None
    lo = [round(min(p[i] for p in pts), 2) for i in range(3)]
    hi = [round(max(p[i] for p in pts), 2) for i in range(3)]
    return lo, hi


roots = [o for o in scene.objects if o.parent is None]
for root in sorted(roots, key=lambda o: o.name):
    kids = list(descendants(root))
    if not kids:
        continue
    kinds = Counter(re.sub(r"\.\d+$", "", k.name) for k in kids)
    print(f"=== {root.name} ({len(kids)} objects) bounds={bounds(kids)}")
    print("   ", dict(sorted(kinds.items())))
    if root.animation_data and root.animation_data.action:
        action = root.animation_data.action
        for layer in getattr(action, "layers", []):
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for fc in bag.fcurves:
                        keys = [(int(k.co[0]), round(k.co[1], 2)) for k in fc.keyframe_points]
                        print(f"    anim {fc.data_path}[{fc.array_index}] {keys}")
        for fc in getattr(action, "fcurves", []):
            keys = [(int(k.co[0]), round(k.co[1], 2)) for k in fc.keyframe_points]
            print(f"    anim {fc.data_path}[{fc.array_index}] {keys}")

free = [o.name for o in scene.objects if o.parent is None and not o.children]
print("=== Unparented objects:", free)
print("=== Materials in use:", sorted(m.name for m in bpy.data.materials if m.users))
cam = scene.camera
print("=== Camera", cam.data.type, "lens", round(cam.data.lens, 1), "ortho", round(cam.data.ortho_scale, 2),
      "rot", tuple(round(v, 2) for v in cam.rotation_euler))
print("=== World", scene.world.name if scene.world else None, "film_transparent", scene.render.film_transparent)
