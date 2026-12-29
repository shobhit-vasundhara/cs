"""Shared helpers for the Blender asset build scripts."""
import bpy, os
from mathutils import Vector, Matrix

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def load(path):
    bpy.ops.import_scene.gltf(filepath=path)
    for o in list(bpy.data.objects):
        if o.name.startswith('Icosphere'):
            bpy.data.objects.remove(o)

def bounds(objs):
    lo = Vector((1e9,) * 3); hi = -lo
    for o in objs:
        for v in o.data.vertices:
            for i in range(3):
                lo[i] = min(lo[i], v.co[i]); hi[i] = max(hi[i], v.co[i])
    return lo, hi

def bake_meshes(rest=True):
    """Replace every mesh object by a static, world-space copy."""
    for a in bpy.data.objects:
        if a.type == 'ARMATURE':
            a.data.pose_position = 'REST' if rest else 'POSE'
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in [o for o in bpy.data.objects if o.type == 'MESH']:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(o.matrix_world)
        n = bpy.data.objects.new(o.name, me); bpy.context.collection.objects.link(n)
        n['src'] = o.name
        out.append(n)
    for o in list(bpy.data.objects):
        if o not in out:
            bpy.data.objects.remove(o)
    return out

def select(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

def split_loose(objs):
    select(objs)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    return [o for o in bpy.data.objects if o.type == 'MESH']

def join(objs, name):
    select(objs)
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    return o

def limit_textures(color, other):
    """Downscale images: base colour to `color` px, the rest to `other` px."""
    col = set()
    for m in bpy.data.materials:
        if not m.use_nodes: continue
        for n in m.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                for l in n.inputs['Base Color'].links:
                    stack = [l.from_node]
                    while stack:
                        k = stack.pop()
                        if k.type == 'TEX_IMAGE' and k.image: col.add(k.image.name)
                        for i in k.inputs:
                            stack += [q.from_node for q in i.links]
    for im in bpy.data.images:
        mx = max(im.size[0], im.size[1]); lim = color if im.name in col else other
        if mx > lim:
            im.scale(int(im.size[0] * lim / mx), int(im.size[1] * lim / mx))

def export(path, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=86,
                              export_tangents=True, export_yup=True, **kw)
    print('EXPORTED', path, os.path.getsize(path) // 1024, 'KB')
