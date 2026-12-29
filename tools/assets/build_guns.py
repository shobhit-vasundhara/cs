"""blender -b -P build_guns.py -- <srcDir> <outDir> id...
Normalises weapon models: inches, muzzle -Z (glTF), up +Y, origin on the trigger-hand grip.
Splits them into `body`, `mag` and `bolt` nodes so the game can animate them."""
import bpy, sys, math, os
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

args = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = args[0], args[1]
mid = lambda o: (lambda b: (b[0] + b[1]) / 2)(bounds([o]))
def inside(o, lo, hi):
    a, b = bounds([o]); return all(a[i] >= lo[i] - .05 and b[i] <= hi[i] + .05 for i in range(3))
named = lambda *k: (lambda o: any(o['src'].startswith(x) or o.name.startswith(x) for x in k))
G = {
 # id: src, barrel axis, length (in), grip (y, z) from the rear-bottom corner, centre x, loose split, mag, bolt, drop
 'ak47':   dict(src='831519', ax='+Y', len=34.6, grip=(10.5, 5.6), x=-.36, loose=True, pose=True, mag=lambda o: inside(o, (-1, 14.6, 0), (.3, 20.3, 8.1)),
                bolt=lambda o: inside(o, (-.3, 14, 8.3), (1.4, 18.3, 9.4)), drop=lambda o, lo, hi: bounds([o])[1].z < lo.z + (hi.z - lo.z) * .35),
 'm4a1':   dict(src='c417b8', ax='+X', len=33, grip=(8.6, 3.7), x=0, mag=named('Box099'), bolt=named('M4_Bullet')),
 'awp':    dict(src='bacc05', ax='-X', len=46.5, grip=(12.3, 2.9), x=-.76, mag=named('mag_'), bolt=named('bolt_')),
 'mp5':    dict(src='c503d9', ax='-X', len=27, grip=(12.9, 4.4), x=0, loose=True, mag=lambda o: inside(o, (-.45, 18.6, 0), (.45, 22.5, 7.5))),
 'usp':    dict(src='b87a30', ax='-Y', len=7.7, grip=(1.5, 2.7), x=.09, mag=named('Magazine'), bolt=named('Slide_'), drop=lambda o, lo, hi: named('Bullet')(o)),
 'deagle': dict(src='cabde5', ax='-Y', len=10.6, grip=(2.5, 2.7), x=0, mag=named('Magazine', 'BaseInside'), bolt=named('Slide_low', 'BoltMain', 'BoltAdd', 'BoltBack', 'BoltButton', 'Safety', 'RearSight'),
                drop=lambda o, lo, hi: any(m and m.name.startswith('Bullet') for m in o.data.materials)),
 'glock':  dict(src='5f6ec5', ax='-Y', len=7.9, grip=(1.9, 2.8), x=0, mag=named('mag'), bolt=named('slide'), drop=lambda o, lo, hi: named('bullet')(o)),
 'knife':  dict(src='eb61a5', ax='-Y', len=11.8, grip=(2.6, 1.4), x=0),
}
for id in args[2:]:
    c = G[id]; reset(); load(f"{SRC}/{c['src']}.glb")
    obs = bake_meshes(rest=not c.get('pose'))
    r = {'+Y': 0, '+X': 90, '-X': -90, '-Y': 180}[c['ax']]
    for o in obs: o.data.transform(Matrix.Rotation(math.radians(r), 4, 'Z'))
    if c.get('loose'): obs = split_loose(obs)
    if 'drop' in c:
        lo, hi = bounds(obs)
        for o in [o for o in obs if c['drop'](o, lo, hi)]:
            obs.remove(o); bpy.data.objects.remove(o)
    lo, hi = bounds(obs); s = c['len'] / (hi.y - lo.y); org = Vector(((lo.x + hi.x) / 2, lo.y, lo.z))
    # Part rules below are written in absolute x for asymmetric guns, so x is centred the same way as when measured.
    for o in obs: o.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation(-org) if False else Matrix.Scale(s, 4) @ Matrix.Translation(Vector((-org.x, -org.y, -org.z))))
    groups = {'body': [], 'mag': [], 'bolt': []}
    for o in obs:
        k = 'mag' if 'mag' in c and c['mag'](o) else 'bolt' if 'bolt' in c and c['bolt'](o) else 'body'
        groups[k].append(o)
    print('GUN', id, {k: len(v) for k, v in groups.items()})
    if id in ('ak47', 'awp'):  # centre on the barrel, not on the bounding box
        far = [v.co.x for o in groups['body'] for v in o.data.vertices if v.co.y > c['len'] - 2]
        cx = (min(far) + max(far)) / 2
    else: cx = c['x']
    for k, v in groups.items():
        if not v: continue
        o = join(v, k)
        o.data.transform(Matrix.Translation(Vector((-cx, -c['grip'][0], -c['grip'][1]))))
        for m in o.data.materials: m and setattr(m, 'use_backface_culling', id != 'awp')
        lo, hi = bounds([o]); print('  ', k, len(o.data.polygons), [round(x, 1) for x in lo], [round(x, 1) for x in hi])
    limit_textures(2048 if c['len'] > 20 else 1024, 1024)
    export(f'{OUT}/{id}.glb')
