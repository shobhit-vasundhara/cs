"""blender -b -P build_characters.py -- <srcDir> <mannequin.glb> <outDir> ct|t
Game-ready operators: upright metre-scale rig with clean bone names, prop weapon and patches removed,
decimated, merged per material, with locomotion clips retargeted from the CC0 Universal Animation Library.
Writes <out>/<team>.glb and <out>/hold.json (rifle-grip hand and finger pose, taken from the author's pose)."""
import bpy, sys, os, json, math
from mathutils import Vector, Matrix, Quaternion
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
SRC, MANN, OUT, team = sys.argv[sys.argv.index('--') + 1:]
CLIPS = {'Idle': 'Idle_Loop', 'Walk': 'Walk_Loop', 'Run': 'Jog_Fwd_Loop', 'Sprint': 'Sprint_Loop', 'CrouchIdle': 'Crouch_Idle_Loop',
         'CrouchWalk': 'Crouch_Fwd_Loop', 'Air': 'Jump_Loop', 'Death': 'Death01'}
MAP = {'Hips': 'hips', 'Spine': 'spine.001', 'Spine1': 'spine.002', 'Spine2': 'spine.003', 'Neck': 'neck', 'Head': 'head'}
for S, s in (('Left', 'L'), ('Right', 'R')):
    MAP.update({f'{S}Shoulder': f'shoulder.{s}', f'{S}Arm': f'upper_arm.{s}', f'{S}ForeArm': f'forearm.{s}', f'{S}Hand': f'hand.{s}',
                f'{S}UpLeg': f'thigh.{s}', f'{S}Leg': f'shin.{s}', f'{S}Foot': f'foot.{s}', f'{S}ToeBase': f'toe.{s}'})
NEXT = {'Hips': 'Spine', 'Spine': 'Spine1', 'Spine1': 'Spine2', 'Spine2': 'Neck', 'Neck': 'Head'}
for S in ('Left', 'Right'):
    NEXT.update({f'{S}Arm': f'{S}ForeArm', f'{S}ForeArm': f'{S}Hand', f'{S}Hand': f'{S}HandMiddle1', f'{S}UpLeg': f'{S}Leg', f'{S}Leg': f'{S}Foot', f'{S}Foot': f'{S}ToeBase'})

# ---- 1. Sample the source clips as armature-space matrices.
reset(); load(MANN)
rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); sc = bpy.context.scene
srcRest = {b.name[4:]: (rig.matrix_world @ b.matrix_local) for b in rig.data.bones if b.name.startswith('DEF-')}
samples = {}
if rig.animation_data is None: rig.animation_data_create()
for t in rig.animation_data.nla_tracks: t.mute = True
for name, clip in CLIPS.items():
    act = bpy.data.actions[clip]; rig.animation_data.action = act
    if hasattr(rig.animation_data, 'action_slot') and act.slots: rig.animation_data.action_slot = act.slots[0]
    f0, f1 = (int(round(x)) for x in act.frame_range); fr = []
    for f in range(f0, f1 + 1):
        sc.frame_set(f)
        fr.append({b.name[4:]: (rig.matrix_world @ b.matrix).copy() for b in rig.pose.bones if b.name.startswith('DEF-')})
    samples[name] = fr
fps = sc.render.fps

# ---- 2. Load the operator; read the author's posed frame.
reset(); load(f"{SRC}/{'9e82fa' if team == 'ct' else '43a561'}.glb"); sc = bpy.context.scene; sc.render.fps = fps
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); sc.frame_set(1); bpy.context.view_layer.update()
clean = lambda n: n.replace('mixamorig:', '').rsplit('_', 1)[0]
posed = {clean(b.name): (arm.matrix_world @ b.matrix).normalized() for b in arm.pose.bones}
parent = {clean(b.name): clean(b.parent.name) if b.parent else None for b in arm.data.bones}
C = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # bind pose lies on its back: stand it up
restW = {clean(b.name): C @ arm.matrix_world @ b.matrix_local for b in arm.data.bones}

def under(o, pre):
    while o:
        if any(o.name.startswith(p) for p in pre): return True
        o = o.parent
    return False
GUN = ('part_2_low', 'Gun_', 'Magazine_', 'Stock_')
guns = [o for o in bpy.data.objects if o.type == 'MESH' and under(o, GUN)]
if team == 'ct':
    # Weapon basis from the posed rifle: barrel = longest principal axis, up = second.
    P = np.array([(o.matrix_world @ v.co)[:] for o in guns for v in o.data.vertices]); P -= P.mean(0)
    w, V = np.linalg.eigh(P.T @ P); fwd = Vector(V[:, 2]); up = Vector(V[:, 1])
    if fwd.dot(posed['LeftHand'].translation - posed['RightHand'].translation) < 0: fwd = -fwd
    if up.z < 0: up = -up
    right = fwd.cross(up).normalized(); B = Matrix((right, fwd, up)).transposed()
    conv = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))
    q = lambda m: (lambda k: [round(k.x, 5), round(k.y, 5), round(k.z, 5), round(k.w, 5)])(m.to_quaternion())
    hold = {'handR': q(conv @ B.transposed() @ posed['RightHand'].to_3x3()), 'handL': q(conv @ B.transposed() @ posed['LeftHand'].to_3x3()), 'fingers': {}}
    for n in posed:
        if 'Hand' in n and n[-1].isdigit(): hold['fingers'][n] = q((posed[parent[n]].inverted() @ posed[n]).to_3x3())
    # Full weapon-space rotations, used to give the first-person arms the same grip.
    hold['raw'] = {n: [list(r) for r in (B.transposed() @ posed[n].to_3x3())] for n in posed if 'Hand' in n}
    hold['rawRest'] = {n: [list(r) for r in restW[n].normalized().to_3x3()] for n in posed if 'Hand' in n}
    hold['rawPos'] = {n: list(restW[n].translation) for n in posed if 'Hand' in n}
    os.makedirs(OUT, exist_ok=True); json.dump(hold, open(f'{OUT}/hold.json', 'w'))

# ---- 3. Strip props and patches; stand meshes up in bind pose.
drop = [o for o in bpy.data.objects if o.type == 'MESH' and (o in guns and not under(o, ('Magazine.',)) or any(m and 'patch' in m.name for m in o.data.materials))]
for o in drop: bpy.data.objects.remove(o)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
toRest = restW['Spine2'].normalized() @ posed['Spine2'].inverted()
for o in meshes:
    skinned = any(m.type == 'ARMATURE' for m in o.modifiers)
    M = C @ o.matrix_world if skinned else toRest @ o.matrix_world
    if o.data.users > 1: o.data = o.data.copy()
    mods = [m for m in o.modifiers]
    for m in mods: o.modifiers.remove(m)
    o.parent = None; o.matrix_world = Matrix(); o.data.transform(M)
    for g in o.vertex_groups: g.name = clean(g.name)
    if not skinned:
        o.vertex_groups.new(name='Spine2').add(range(len(o.data.vertices)), 1, 'REPLACE')
    n = len(o.data.polygons)
    if n > 1000:
        select([o]); d = o.modifiers.new('d', 'DECIMATE'); d.ratio = {'helmet': .3, 'boots': .3, 'night_vis_goggles': .28, 'eyes': .2, 'face': .75}.get(o.data.materials[0].name, .3 if n < 2400 or 'pouch' in o.data.materials[0].name or 'Mag' in o.data.materials[0].name else .8)
        bpy.ops.object.modifier_apply(modifier='d')
arm.animation_data_clear(); 
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
arm.data.transform(C @ arm.matrix_world); arm.parent = None; arm.matrix_world = Matrix()
for b in arm.data.bones: b.name = clean(b.name)
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o)
by = {}
for o in meshes: by.setdefault(o.data.materials[0].name, []).append(o)
meshes = [join(v, k) for k, v in by.items()]
feet = min(v.co.z for o in meshes for v in o.data.vertices)
for o in meshes:
    o.data.transform(Matrix.Translation((0, 0, -feet)))
    o.parent = arm; m = o.modifiers.new('Armature', 'ARMATURE'); m.object = arm
arm.data.transform(Matrix.Translation((0, 0, -feet))); arm.name = 'Rig'
bpy.context.view_layer.update()
print('CHAR', team, 'tris', sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons), 'meshes', len(meshes), 'height', max(v.co.z for o in meshes for v in o.data.vertices))

# ---- 4. Retarget.
rest = {b.name: b.matrix_local.copy() for b in arm.data.bones}
order = [b.name for b in arm.data.bones]
par = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}
srcPos = lambda n: srcRest[n].translation
def align(n):
    nx = NEXT.get(n)
    if not nx or n in ('Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'): return Quaternion()
    s2 = MAP[nx] if nx in MAP else ('f_middle.01.' + ('L' if n[0] == 'L' else 'R'))
    return (rest[nx].translation - rest[n].translation).rotation_difference(srcPos(s2) - srcPos(MAP[n]))
A = {n: align(n) for n in MAP}
legT = (rest['LeftFoot'].translation - rest['LeftUpLeg'].translation).length; legS = (srcPos('foot.L') - srcPos('thigh.L')).length; k = legT / legS
arm.animation_data_create()
for name, frames in samples.items():
    act = bpy.data.actions.new(name); arm.animation_data.action = act
    prev = {}
    for f, fr in enumerate(frames):
        W = {}
        for n in order:
            loc = rest[par[n]].inverted() @ rest[n] if par[n] else rest[n]
            inh = W[par[n]] @ loc if par[n] else loc
            if n in MAP:
                s = MAP[n]; D = (fr[s].to_quaternion() @ srcRest[s].to_quaternion().inverted())
                R = (D @ A[n] @ rest[n].to_quaternion()).to_matrix().to_4x4()
                pos = inh.translation
                if n == 'Hips':
                    pos = rest['Hips'].translation + (fr[s].translation - srcRest[s].translation) * k
                W[n] = Matrix.Translation(pos) @ R
                basis = inh.inverted() @ W[n]; pb = arm.pose.bones[n]; pb.rotation_mode = 'QUATERNION'
                qn = basis.to_quaternion()
                if n in prev and qn.dot(prev[n]) < 0: qn.negate()
                prev[n] = qn; pb.rotation_quaternion = qn; pb.keyframe_insert('rotation_quaternion', frame=f)
                if n == 'Hips': pb.location = basis.translation; pb.keyframe_insert('location', frame=f)
            else: W[n] = inh
    if f == 0: print('single frame', name)
    tr = arm.animation_data.nla_tracks.new(); tr.name = name
    st = tr.strips.new(name, 0, act); st.name = name
    if hasattr(st, 'action_slot') and act.slots: st.action_slot = act.slots[0]
    arm.animation_data.action = None
    for pb in arm.pose.bones: pb.matrix_basis = Matrix()
limit_textures(1024, 1024 if team == 'x' else 512)
export(f'{OUT}/{team}.glb', export_animations=True, export_animation_mode='NLA_TRACKS', export_force_sampling=False, export_optimize_animation_size=True, export_def_bones=False)
bpy.ops.wm.save_as_mainfile(filepath=f'/tmp/none.blend') if False else None
