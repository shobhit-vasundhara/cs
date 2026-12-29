"""blender -b -P fit_hands.py -- <assetsDir> [previewDir pose,pose,...]
Fits the first-person hands to the real weapon meshes and writes characters/hands.json.
For every pose the palm is placed by hand (POSES below); each finger then closes joint by joint until its skin
touches the weapon, or the other hand. All vectors are in weapon space: x right, y up, -z towards the muzzle, inches."""
import bpy, sys, os, json, struct, math
import numpy as np
from mathutils import Vector as V, Quaternion as Q, Matrix
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from hand_poses import POSES, WEAPONS

FINGERS = ('point', 'middle', 'ring', 'pink')
LIMIT = (92, 108, 72)
SCALE = 0.92  # arms are drawn at this size (ARM_SCALE in viewmodel.ts)
ELBOW = {'R': (.3, -.45, 1), 'L': (-.62, -.5, 1)}  # rough wrist-to-elbow direction, for previews only

# ---------- glTF reading, kept in game axes ----------
class Glb:
    def __init__(s, path):
        d = open(path, 'rb').read(); n = struct.unpack('<I', d[12:16])[0]
        s.j = json.loads(d[20:20 + n]); s.b = d[28 + n:]
        s.parent = {c: i for i, x in enumerate(s.j['nodes']) for c in x.get('children', [])}
    def acc(s, i):
        a = s.j['accessors'][i]; v = s.j['bufferViews'][a['bufferView']]
        t = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride'); w = np.dtype(t).itemsize * k
        if st and st != w: r = np.stack([np.frombuffer(s.b, t, k, o + q * st) for q in range(a['count'])])
        else: r = np.frombuffer(s.b, t, a['count'] * k, o).reshape(a['count'], k)
        return r / {5121: 255, 5123: 65535}[a['componentType']] if a.get('normalized') else r
    def world(s, i):
        x = s.j['nodes'][i]
        if 'matrix' in x: m = np.array(x['matrix'], float).reshape(4, 4).T
        else:
            q = x.get('rotation', [0, 0, 0, 1]); m = np.array(Matrix.LocRotScale(V(x.get('translation', (0, 0, 0))), Q((q[3], *q[:3])), V(x.get('scale', (1, 1, 1)))))
        return s.world(s.parent[i]) @ m if i in s.parent else m

class Arms:
    def __init__(s, path):
        g = Glb(path); s.names = [n.get('name') for n in g.j['nodes']]; s.id = {n: i for i, n in enumerate(s.names)}
        s.par = {n: s.names[g.parent[i]] if i in g.parent else None for i, n in enumerate(s.names)}
        s.rest = {n: Matrix(g.world(i)) for i, n in enumerate(s.names)}
        s.pos = {n: m.translation * SCALE for n, m in s.rest.items()}
        s.rot = {n: m.to_quaternion() for n, m in s.rest.items()}
        node = next(n for n in g.j['nodes'] if 'mesh' in n); p = g.j['meshes'][node['mesh']]['primitives'][0]; a = p['attributes']
        s.v = g.acc(a['POSITION']).astype(float) * SCALE; s.f = g.acc(p['indices']).reshape(-1, 3).astype(int)
        sk = g.j['skins'][node['skin']]; ib = g.acc(sk['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
        s.joints = [s.names[i] for i in sk['joints']]; s.ib = ib; s.jn = g.acc(a['JOINTS_0']).astype(int); s.wt = g.acc(a['WEIGHTS_0']).astype(float)
        top = np.array(s.joints)[s.jn[np.arange(len(s.v)), s.wt.argmax(1)]]; s.top = top
        s.tip, s.rad = {}, {}
        for h in 'LR':
            for f in FINGERS + ('thumb',):
                a3, a2 = s.pos[f'{h}_{f}3'], s.pos[f'{h}_{f}2']; d = (a3 - a2).normalized(); vs = [V(x) for x in s.v[np.isin(top, [f'{h}_{f}3', f'{h}_{f}4'])]]
                c = sum(vs, V()) / len(vs); d = (c - a3).normalized(); l = max((x - a3).dot(d) for x in vs)
                s.tip[f'{h}_{f}'] = a3 + d * l
                pts = [s.pos[f'{h}_{f}{i}'] for i in (1, 2, 3)] + [s.tip[f'{h}_{f}']]
                for i in range(3):
                    vs = [V(x) for x in s.v[np.isin(top, [f'{h}_{f}{i + 1}'] + ([f'{h}_{f}4'] if i == 2 else []))]]
                    dd = (pts[i + 1] - pts[i]).normalized(); r = [((x - pts[i]) - dd * (x - pts[i]).dot(dd)).length for x in vs]
                    s.rad[f'{h}_{f}{i + 1}'] = float(np.median(r)) if r else 0.35

def basis(a, b):
    """Rotation matrix with columns a, b made square to a, and their cross product."""
    a = a.normalized(); b = (b - a * b.dot(a)).normalized(); c = a.cross(b)
    return Matrix((a, b, c)).transposed()

def seg_dist(bvh, a, b):
    best = 1e9
    for i in range(7):
        h = bvh.find_nearest(a.lerp(b, i / 6))
        if h[0] is not None: best = min(best, h[3])
    return best

class Hand:
    """Poses one hand; `D` holds each bone's rotation away from the bind pose."""
    def __init__(s, arms, side, spec):
        s.A, s.h, s.p = arms, side, spec
        P = arms.pos; w = P[f'{side}_wrist']; sg = -1 if side == 'R' else 1
        s.fwd = (P[f'{side}_middle1'] - w).normalized(); up = P[f'{side}_point1'] - P[f'{side}_pink1']; up = (up - s.fwd * up.dot(s.fwd)).normalized()
        s.palm = s.fwd.cross(up) * -sg * -1 if side == 'L' else up.cross(s.fwd)
        if side == 'L': s.palm = s.fwd.cross(up)
        al, pn = V(spec['along']), V(spec['palm'])
        s.R = basis(al, pn) @ basis(s.fwd, s.palm).transposed()
        s.pos = {}; s.D = {f'{side}_wrist': s.R}
        k = V(spec['knuckle'])  # where the middle knuckle joint goes
        s.pos[f'{side}_wrist'] = k - s.R @ (P[f'{side}_middle1'] - w)
        s.w0 = w; s.D[f'{side}_palm'] = s.R; s.pos[f'{side}_palm'] = s.at(P[f'{side}_palm'])
    def at(s, p): return s.pos[f'{s.h}_wrist'] + s.R @ (p - s.w0)
    def finger(s, f, ang, spread):
        """Lay a finger out from absolute joint angles; returns its four points."""
        A, n = s.A, f'{s.h}_{f}'; P = [A.pos[f'{n}{i}'] for i in (1, 2, 3)] + [A.tip[n]]
        dirs = [(P[i + 1] - P[i]).normalized() for i in range(3)]
        side = s.palm.cross(s.fwd)                      # hinge when the finger points straight ahead
        b = dirs[0] - s.palm * dirs[0].dot(s.palm); b = s.fwd.lerp(b.normalized(), 0.45).normalized()
        b = Q(s.palm, math.radians(spread * (1 if s.h == 'R' else -1))) @ b
        hinge = b.cross(s.palm).normalized()
        q = s.at(P[0]); pts = [q]; t = 0
        for i in range(3):
            t += math.radians(ang[i]); d = b * math.cos(t) + s.palm * math.sin(t)
            bind_h = dirs[i].cross(s.palm).normalized()
            D = s.R @ basis(d, hinge) @ basis(dirs[i], bind_h).transposed()
            s.D[f'{n}{i + 1}'] = D; s.pos[f'{n}{i + 1}'] = q; q = q + D @ (P[i + 1] - P[i]); pts.append(q)
        return pts
    def close(s, f, bvh):
        c = s.p.get('fingers', {}).get(f, {}); spread = c.get('spread', 0)
        if 'fix' in c: return s.finger(f, c['fix'], spread)
        ang = list(c.get('from', (0, 4, 2))); lim = c.get('to', LIMIT); live = [True] * 3; rate = c.get('rate', (1.5, 1.7, 1.0)); press = c.get('press', 0.9)
        r = [s.A.rad[f'{s.h}_{f}{i}'] * press for i in (1, 2, 3)]
        # Clearance of each segment; one that already touches may still slide along or away, but not press in.
        gap = lambda pts: [seg_dist(bvh, pts[k].lerp(pts[k + 1], 0.35 if k == 0 else 0.1), pts[k + 1].lerp(pts[k], 0.12)) for k in range(3)]
        was = gap(s.finger(f, ang, spread))
        for _ in range(140):
            if not any(live): break
            for i in range(3):
                if not live[i]: continue
                old = ang[i]; ang[i] = min(lim[i], ang[i] + rate[i])
                if ang[i] >= lim[i]: live[i] = False
                now = gap(s.finger(f, ang, spread))
                hit = next((k for k in range(i, 3) if now[k] < r[k] and now[k] < was[k] - 0.004), None)
                if hit is None: was = now; continue
                ang[i] = old
                for q in range(hit + 1 if hit > i else i + 1): live[q] = False
        s.ang = getattr(s, 'ang', {}); s.ang[f] = [round(x) for x in ang]
        return s.finger(f, ang, spread)
    def thumb(s, bvh):
        A, n = s.A, f'{s.h}_thumb'; P = [A.pos[f'{n}{i}'] for i in (1, 2, 3)] + [A.tip[n]]; q = s.at(P[0]); D = s.R
        for i, t in enumerate(s.p['thumb']):
            d = D @ (P[i + 1] - P[i]); t = V(t).normalized(); D = d.normalized().rotation_difference(t).to_matrix() @ D
            s.D[f'{n}{i + 1}'] = D; s.pos[f'{n}{i + 1}'] = q; q = q + D @ (P[i + 1] - P[i])
    def fit(s, bvh):
        for f in FINGERS: s.close(f, bvh)
        s.thumb(bvh); return s
    def skin(s, forearm=True):
        A = s.A; M = []; h = s.h; e0 = A.pos[f'{h}_elbow']; d = s.R @ (e0 - s.w0); we = V(s.p.get('elbow', ELBOW[h])).normalized()
        ER = d.normalized().rotation_difference(we).to_matrix() @ s.R; ep = s.pos[f'{h}_wrist'] + we * d.length
        for i, n in enumerate(A.joints):
            if n in s.D: R, p, o = s.D[n], s.pos[n], A.pos[n]
            elif n[:-1] + '3' in s.D and n.endswith('4'): R, p, o = s.D[n[:-1] + '3'], s.pos[n[:-1] + '3'], A.pos[n[:-1] + '3']
            else: R, p, o = ER, ep, e0
            m = Matrix.Translation(p) @ R.to_4x4() @ Matrix.Translation(-o); M.append(np.array(m))
        M = np.array(M); h = np.c_[A.v, np.ones(len(A.v))]
        out = np.einsum('vk,vkij,vj->vi', A.wt, M[A.jn], h)[:, :3]
        keep = np.char.startswith(A.top.astype(str), s.h + '_') & (True if forearm else ~np.isin(A.top, [s.h + '_arm', s.h + '_elbow']))
        return out, A.f[keep[A.f].all(1)]
    def data(s):
        A, h = s.A, s.h; qj = lambda q: [round(x, 5) for x in (q.x, q.y, q.z, q.w)]
        W = {n: D.to_quaternion() @ A.rot[n] for n, D in s.D.items()}
        o = {'pos': [round(x, 4) for x in s.pos[f'{h}_wrist']], 'rot': qj(W[f'{h}_wrist']), 'fingers': {}}
        for f in ('palm', *[f'{f}{i}' for f in FINGERS + ('thumb',) for i in (1, 2, 3)]):
            n = f'{h}_{f}'; o['fingers'][f] = qj(W[A.par[n]].inverted() @ W[n])
        return o

def weapon(assets, name, hide=()):
    rot, off = WEAPONS.get(name, ((0, 0, 0), (0, 0, 0))); g = Glb(f'{assets}/weapons/{name}.glb'); vs, fs = [], []; n = 0
    from mathutils import Euler
    R = Euler([math.radians(a) for a in rot], 'XYZ').to_matrix().to_4x4(); T = np.array(Matrix.Translation(V(off)) @ R)
    for i, x in enumerate(g.j['nodes']):
        if 'mesh' not in x or x.get('name') in hide: continue
        W = T @ g.world(i)
        for p in g.j['meshes'][x['mesh']]['primitives']:
            v = g.acc(p['attributes']['POSITION']); v = (np.c_[v, np.ones(len(v))] @ W.T)[:, :3]; f = g.acc(p['indices']).reshape(-1, 3).astype(int)
            vs.append(v); fs.append(f + n); n += len(v)
    return np.concatenate(vs), np.concatenate(fs)

def tree(*m):
    v, f, n = [], [], 0
    for a, b in m: v += [V(x) for x in a]; f += (b + n).tolist(); n += len(a)
    return BVHTree.FromPolygons(v, f)

def preview(name, meshes, out, focus, d, eye):
    reset(); s = bpy.context.scene; s.render.engine = 'BLENDER_WORKBENCH'; s.render.resolution_x, s.render.resolution_y = 560, 460
    sh = s.display.shading; sh.light = 'STUDIO'; sh.color_type = 'OBJECT'; sh.show_cavity = True; sh.show_shadows = False
    w = bpy.data.worlds.new('w'); s.world = w; sh.background_type = 'VIEWPORT'; sh.background_color = (.35, .4, .45)
    C = lambda v: V((v[0], -v[2], v[1]))
    for (v, f), c in meshes:
        me = bpy.data.meshes.new('m'); me.from_pydata([C(x) for x in v], [], f.tolist()); me.shade_smooth(); o = bpy.data.objects.new('m', me); o.color = (*c, 1); bpy.context.collection.objects.link(o)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); bpy.context.collection.objects.link(cam); s.camera = cam; cam.data.clip_start = .05
    F = V(focus)
    for k, u in enumerate(((-1, .1, 0), (1, .1, 0), None, (-.1, 1, .15), (.1, -.1, -1), (-.15, -1, .1))):
        if k > int(os.environ.get('VIEWS', 6)) - 1: break
        e = C(F + V(u).normalized() * d) if u else C(eye); cam.location = e; cam.rotation_euler = (C(F) - e).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 50 if u else 42
        s.render.filepath = f'{out}/{name}_{k}.png'; bpy.ops.render.render(write_still=True)

if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]; assets = a[0]; out = a[1] if len(a) > 1 else None; only = a[2].split(',') if len(a) > 2 else list(POSES)
    arms = Arms(f'{assets}/characters/arms.glb'); res = {}
    for name in only:
        P = POSES[name]; gun = weapon(assets, P['weapon'], P.get('hide', ())); r = {}; done = []; meshes = [(gun, (.25, .27, .3))]
        for side in P.get('order', 'RL'):
            if side not in P: continue
            h = Hand(arms, side, P[side]).fit(tree(gun, *done)); m = h.skin(False); done.append(m); r[side] = h.data(); meshes.append((h.skin(), (.85, .6, .48) if side == 'R' else (.55, .7, .85)))
            print('FIT', name, side, getattr(h, 'ang', {}))
        res[name] = r
        if out: preview(name, meshes, out, P.get('focus', (0, 0, -1)), P.get('dist', 15), P.get('eye', (-3.6, 5.6, 19)))
    if not out: json.dump(res, open(f'{assets}/characters/hands.json', 'w'), separators=(',', ':')); print('WROTE', len(res))
