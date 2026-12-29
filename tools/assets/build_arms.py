"""blender -b -P build_arms.py -- <srcDir> <outDir>
First-person arms in inches with clean bone names. Hand poses come from fit_hands.py, colours from paint_arms.py."""
import bpy, sys, os
from mathutils import Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
SRC, OUT = sys.argv[sys.argv.index('--') + 1:]
reset(); load(f'{SRC}/e3c42c.glb')
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
clean = lambda n: n.rsplit('_', 1)[0]
S = Matrix.Scale(1 / 2.54, 4)
mw = S @ mesh.matrix_world; aw = S @ arm.matrix_world
for m in list(mesh.modifiers): mesh.modifiers.remove(m)
mesh.parent = None; mesh.matrix_world = Matrix(); mesh.data.transform(mw)
for g in mesh.vertex_groups: g.name = clean(g.name)
arm.animation_data_clear()
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
arm.data.transform(aw); arm.parent = None; arm.matrix_world = Matrix(); arm.name = 'Arms'
for b in arm.data.bones: b.name = clean(b.name)
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o)
mesh.parent = arm; md = mesh.modifiers.new('Armature', 'ARMATURE'); md.object = arm
os.makedirs(OUT, exist_ok=True)
limit_textures(2048, 1024)
export(f'{OUT}/arms.glb', export_animations=False)
