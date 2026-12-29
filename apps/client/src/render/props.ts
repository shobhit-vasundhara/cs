import * as pc from 'playcanvas';
import { compressModel } from './textures.ts';
import { setSunlit } from './lightmap.ts';
import { PROP_UNITS_PER_M, type PropModel, type PropPlacement } from '@sandline/shared/map/props.ts';

/**
 * Load the map's CC0 glTF props and place them. Placement, scale and
 * collision come from the shared map; the model is centred on its own
 * bounding box so it sits exactly on its collision box.
 */
export async function loadProps(app: pc.AppBase, base: string, props: PropPlacement[], sunAt: (x: number, y: number, z: number) => boolean): Promise<pc.Entity> {
  const root = new pc.Entity('props');
  const models = [...new Set(props.map((p) => p.model))];
  const containers = new Map<PropModel, pc.Asset>();
  await Promise.all(models.map((id) => new Promise<void>((resolve) => {
    app.assets.loadFromUrl(`${base}/models/${id}/${id}.gltf`, 'container', (err, asset) => {
      if (err || !asset) { console.warn('[props] failed to load', id, err); return resolve(); }
      containers.set(id, asset);
      void compressModel(app.graphicsDevice, asset.resource as pc.ContainerResource).finally(resolve);
    });
  })));

  for (const p of props) {
    const asset = containers.get(p.model);
    if (!asset) continue;
    const res = asset.resource as pc.ContainerResource;
    const inst = res.instantiateRenderEntity({ castShadows: false, receiveShadows: false });
    // Pivot that centres the model's bounds at the origin, bottom at y = 0.
    const pivot = new pc.Entity(`prop:${p.model}`);
    const holder = new pc.Entity();
    holder.addChild(inst);
    pivot.addChild(holder);
    const s = PROP_UNITS_PER_M * (p.scale ?? 1);
    holder.setLocalScale(s, s, s);
    if (p.lying) holder.setLocalEulerAngles(90, 0, 0);
    root.addChild(pivot);
    const aabb = boundsOf(inst);
    if (aabb) {
      const c = aabb.center, he = aabb.halfExtents;
      holder.setLocalPosition(-c.x, -(c.y - he.y), -c.z);
    }
    if (!sunAt(p.x, p.y + 40, p.z)) setSunlit(inst.findComponents('render') as pc.RenderComponent[], false);
    pivot.setLocalPosition(p.x, p.y, p.z);
    pivot.setLocalEulerAngles(0, p.yaw, 0);
  }
  return root;
}

function boundsOf(e: pc.Entity): pc.BoundingBox | null {
  let out: pc.BoundingBox | null = null;
  for (const r of e.findComponents('render') as pc.RenderComponent[]) {
    for (const mi of r.meshInstances) {
      if (!out) out = mi.aabb.clone();
      else out.add(mi.aabb);
    }
  }
  return out;
}
