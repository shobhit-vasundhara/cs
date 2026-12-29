"""blender -b -P paint_arms.py -- <charactersDir>
Paints sleeve and glove colours per team over the near-black texture inside arms.glb: arms_t.jpg and arms_ct.jpg.
Cloth folds, stitches and wear come from the model's own occlusion and roughness maps; skin is left alone."""
import bpy, sys, os, tempfile
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fit_hands import Glb
D = sys.argv[-1]; N = 1024
g = Glb(f'{D}/arms.glb'); mat = g.j['materials'][0]; pbr = mat['pbrMetallicRoughness']
def image(tex):
    v = g.j['bufferViews'][g.j['images'][g.j['textures'][tex]['source']]['bufferView']]; o = v.get('byteOffset', 0)
    p = os.path.join(tempfile.mkdtemp(), 'i.jpg'); open(p, 'wb').write(g.b[o:o + v['byteLength']])
    im = bpy.data.images.load(p); im.colorspace_settings.name = 'Non-Color'; im.scale(N, N); return np.array(im.pixels[:], np.float32).reshape(N, N, 4)[::-1, :, :3]
base, orm = image(pbr['baseColorTexture']['index']), image(mat['occlusionTexture']['index'])
node = next(n for n in g.j['nodes'] if 'mesh' in n); p = g.j['meshes'][node['mesh']]['primitives'][0]; a = p['attributes']
uv = g.acc(a['TEXCOORD_0']).astype(float); uv = uv - np.floor(uv); f = g.acc(p['indices']).reshape(-1, 3).astype(int)
names = [g.j['nodes'][i]['name'] for i in g.j['skins'][node['skin']]['joints']]
top = np.array(names)[g.acc(a['JOINTS_0']).astype(int)[np.arange(len(uv)), g.acc(a['WEIGHTS_0']).argmax(1)]]
# UV islands: vertices joined by triangles. An island that mostly follows the forearm is sleeve, the rest is glove.
root = np.arange(len(uv))
def find(i):
    while root[i] != i: root[i] = root[root[i]]; i = root[i]
    return i
for t in f:
    for k in (1, 2): root[find(t[k])] = find(t[0])
r = np.array([find(i) for i in range(len(uv))]); arm = np.char.endswith(top.astype(str), '_elbow') | np.char.endswith(top.astype(str), '_arm')
sleeve = np.zeros((N, N), bool); seen = sleeve.copy()
for t in f:
    q = uv[t] * N; lo = np.maximum(np.floor(q.min(0)).astype(int) - 3, 0); hi = np.minimum(np.ceil(q.max(0)).astype(int) + 3, N)
    if (hi - lo).max() > N / 2: continue
    y, x = np.mgrid[lo[1]:hi[1], lo[0]:hi[0]]; c = np.cross(q[1] - q[0], q[2] - q[0])
    if abs(c) < 1e-9: continue
    w1 = ((x - q[0, 0]) * (q[2, 1] - q[0, 1]) - (y - q[0, 1]) * (q[2, 0] - q[0, 0])) / c; w2 = ((q[1, 0] - q[0, 0]) * (y - q[0, 1]) - (q[1, 1] - q[0, 1]) * (x - q[0, 0])) / c
    e = 3 / max(abs(c) ** .5, 3); m = (w1 > -e) & (w2 > -e) & (w1 + w2 < 1 + e)
    if arm[r == r[t[0]]].mean() > .5: sleeve[lo[1]:hi[1], lo[0]:hi[0]] |= m
skin = np.clip((base[..., 0] - base[..., 2] - .06) / .08, 0, 1)[..., None]
ao, rough, luma = orm[..., :1], orm[..., 1:2], base.mean(2, keepdims=True)
rng = np.random.default_rng(4)
def noise(n):
    s = rng.random((n + 1, n + 1)); t = np.linspace(0, n, N, endpoint=False); i = t.astype(int); u = (t - i); u = u * u * (3 - 2 * u)
    A = s[i][:, i] * (1 - u) + s[i][:, i + 1] * u; B = s[i + 1][:, i] * (1 - u) + s[i + 1][:, i + 1] * u; return A * (1 - u[:, None]) + B * u[:, None]
blot = lambda k, t: np.clip(((noise(k) + .5 * noise(k * 2) + .25 * noise(k * 4)) / 1.75 - t) * 22, 0, 1)[..., None]
weave = (.93 + .07 * ((np.add.outer(np.arange(N), np.arange(N)) % 4) < 2))[..., None]
rgb = lambda *c: np.array(c, np.float32) / 255
TEAM = {'t': (rgb(124, 108, 78), rgb(92, 82, 56), rgb(70, 58, 42), rgb(98, 72, 48)), 'ct': (rgb(66, 75, 92), rgb(48, 56, 70), rgb(35, 40, 51), rgb(72, 75, 79))}
S = sleeve[..., None].astype(np.float32)
for team, (c1, c2, c3, glove) in TEAM.items():
    cloth = c1 * np.ones((N, N, 3), np.float32)
    for c, k, t in ((c2, 9, .52), (c3, 13, .6)): b = blot(k, t); cloth = cloth * (1 - b) + c * b
    cloth = cloth * weave * (.35 + .75 * ao) * (.8 + 2.2 * luma)
    leather = glove * (.3 + .8 * ao) * (.85 + 3.2 * luma) * (1.12 - .25 * rough)
    out = np.clip(base * skin + (cloth * S + leather * (1 - S)) * (1 - skin), 0, 1)
    im = bpy.data.images.new(team, N, N); im.colorspace_settings.name = 'Non-Color'
    im.pixels[:] = np.dstack([out, np.ones((N, N))]).astype(np.float32)[::-1].ravel()
    im.filepath_raw = f'{D}/arms_{team}.jpg'; im.file_format = 'JPEG'; im.save(quality=88)
