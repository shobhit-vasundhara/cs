"""blender -b -P build_items.py -- <srcDir> <outDir> id...   Grenades and the bomb: inches, upright, centred."""
import bpy, sys, os, math
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
args = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = args[0], args[1]
I = {'he': ('aed63c', 4.2), 'flash': ('2799b0', 5.2), 'smoke': ('463439', 5.4), 'c4': ('dacf98', 11)}
for id in args[2:]:
    src, size = I[id]; reset(); load(f'{SRC}/{src}.glb'); obs = bake_meshes()
    if id == 'smoke': obs = [o for o in obs if o['src'] == sorted(x['src'] for x in obs)[0]]
    for o in list(bpy.data.objects):
        if o not in obs: bpy.data.objects.remove(o)
    lo, hi = bounds(obs); s = size / max(hi - lo)
    for o in obs: o.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation(-(lo + hi) / 2))
    o = join(obs, 'body'); lo, hi = bounds([o]); print('ITEM', id, len(o.data.polygons), lo[:], hi[:])
    if len(o.data.polygons) > 4500:
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = 4500 / len(o.data.polygons)
        select([o]); bpy.ops.object.modifier_apply(modifier='d')
    limit_textures(1024, 512); export(f'{OUT}/{id}.glb')
