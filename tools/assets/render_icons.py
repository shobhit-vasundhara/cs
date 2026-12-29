"""Render every weapon model to a transparent picture for the buy screen and the HUD.

Usage: blender -b -P tools/assets/render_icons.py -- <apps/client/public/assets> [names...]
Prints ASPECT lines: copy them to ASPECT in apps/client/src/ui/hud.ts.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ASSETS = Path(sys.argv[sys.argv.index('--') + 1])
# Longest side in pixels. Guns are seen from their left, muzzle to the left.
ONLY = sys.argv[sys.argv.index('--') + 2:]
GUNS = {'ak47': 1024, 'm4a1': 1024, 'awp': 1024, 'mp5': 900, 'glock': 640, 'usp': 640, 'deagle': 640}
ITEMS = {'knife': 640, 'he': 480, 'flash': 480, 'smoke': 480, 'c4': 480}
# Dark finishes need more light to read on a dark card.
LIGHT = {'m4a1': 2.4, 'mp5': 9, 'ak47': 1.8, 'glock': 2.2, 'usp': 2.8, 'deagle': 0.8, 'awp': 3, 'he': 2}
# Models that lie down in their file: turn the picture (degrees).
ROLL = {'smoke': 90}

scene = bpy.context.scene


def area(at, power, size):
    data = bpy.data.lights.new('key', 'AREA')
    data.energy, data.size = power, size
    ob = bpy.data.objects.new('key', data)
    ob.location = at
    ob.rotation_euler = (-Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(ob)


def shoot(name, pixels):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS / 'weapons' / f'{name}.glb'))
    bpy.context.view_layer.update()
    meshes = [o for o in scene.objects if o.type == 'MESH']
    pts = [o.matrix_world @ v.co for o in meshes for v in o.data.vertices]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    size, mid = hi - lo, (hi + lo) / 2
    print('ICON', name, [round(v, 2) for v in size])
    # Everything is lit and framed at the same scale: longest side one unit.
    k = 1 / max(size)
    root = bpy.data.objects.new('root', None)
    scene.collection.objects.link(root)
    for o in [o for o in scene.objects if o.parent is None and o is not root]:
        o.parent = root
    root.matrix_world = Matrix.Scale(k, 4) @ Matrix.Translation(-mid)
    if name in GUNS:
        view, w, h = Vector((-1, 0, 0)), size.y * k, size.z * k
    else:
        # Seen along the thinnest side, standing up.
        axis = min((0, 1), key=lambda i: size[i])
        view = Vector((-1, 0, 0)) if axis == 0 else Vector((0, -1, 0))
        w, h = size[1 - axis] * k, size.z * k
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.location = view * 4
    cam.rotation_euler = (-view).to_track_quat('-Z', 'Y').to_euler()
    if name in ROLL:
        cam.rotation_euler = (cam.rotation_euler.to_matrix() @ Matrix.Rotation(math.radians(-ROLL[name]), 3, 'Z')).to_euler()
        w, h = h, w
    pad = 1.02
    cam.data.ortho_scale = max(w, h) * pad
    scene.camera = cam
    side = Vector((0, 0, 1)).cross(view)
    p = 45 * LIGHT.get(name, 1.2)
    area(view * 2 + Vector((0, 0, 2.2)) + side * 0.8, p, 1.6)
    area(view * 2.2 - side * 1.6 + Vector((0, 0, 0.2)), p * 0.5, 1.4)
    area(-view * 1.2 + Vector((0, 0, 2)), p * 0.8, 1)
    r = scene.render
    r.resolution_percentage = 100
    s = pixels / max(w, h)
    r.resolution_x, r.resolution_y = max(8, math.ceil(w * s)), max(8, math.ceil(h * s))
    r.filepath = str(ASSETS / 'ui' / f'{name}.webp')
    bpy.ops.render.render(write_still=True)
    print('ASPECT', name, round(r.resolution_x / r.resolution_y, 2))


r = scene.render
r.engine = 'CYCLES'
scene.cycles.samples = 48
scene.cycles.use_denoising = True
r.film_transparent = True
r.image_settings.file_format = 'WEBP'
r.image_settings.quality = 90
r.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
world = scene.world or bpy.data.worlds.new('world')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.82, 0.9, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 0.9
for n, px in {**GUNS, **ITEMS}.items():
    if not ONLY or n in ONLY:
        shoot(n, px)
