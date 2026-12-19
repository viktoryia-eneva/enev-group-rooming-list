"""Print the world bounds of the structural parts of Floor 1 and Floor 2 (for placing new decor)."""
import re

import bpy
from mathutils import Vector

scene = bpy.context.scene
scene.frame_set(scene.frame_end)
WANTED = {"Oak floor", "Rear wall", "Left cutaway wall", "Inner plaster left", "Rear left column", "Rear right column",
          "Window", "Window frame", "Room ceiling", "Navy slab", "Front fascia", "Upholstered headboard", "Pillow",
          "Oak nightstand", "Lampshade", "Desk", "Pot", "Rug", "Bench seat", "Cove strip", "Bed frame", "Duvet"}


def descendants(obj):
    for child in obj.children:
        yield child
        yield from descendants(child)


for floor in ("Floor 1", "Floor 2"):
    root = bpy.data.objects[floor]
    z0 = min((o.matrix_world @ Vector(c)).z for o in descendants(root) if o.type == "MESH" for c in o.bound_box)
    print(f"=== {floor} (z relative to the slab bottom)")
    for o in sorted(descendants(root), key=lambda o: o.name):
        if o.type != "MESH" or re.sub(r"\.\d+$", "", o.name) not in WANTED:
            continue
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        lo = [round(min(p[i] for p in pts) - (z0 if i == 2 else 0), 2) for i in range(3)]
        hi = [round(max(p[i] for p in pts) - (z0 if i == 2 else 0), 2) for i in range(3)]
        print(f"  {o.name:28s} x[{lo[0]:6.2f},{hi[0]:6.2f}] y[{lo[1]:6.2f},{hi[1]:6.2f}] z[{lo[2]:5.2f},{hi[2]:5.2f}]")
