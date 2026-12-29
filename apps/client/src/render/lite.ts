import * as pc from 'playcanvas';

type Kept = Pick<pc.StandardMaterial, 'normalMap' | 'glossMap' | 'aoMap' | 'metalnessMap' | 'useMetalness' | 'useSkybox'> & { specular: pc.Color };
const kept = new WeakMap<pc.StandardMaterial, Kept>();

/**
 * Plain shading for weak graphics cards. Walls and floors fill nearly all of the picture, and here they keep their
 * colours and the baked light and shadows, but give up bumps, gloss and reflections: one texture read for five.
 */
export function setLite(root: pc.Entity, on: boolean): void {
  const seen = new Set<pc.Material>();
  for (const r of root.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) {
    const m = mi.material as pc.StandardMaterial;
    if (!m?.lightMap || seen.has(m)) continue;
    seen.add(m);
    const was = kept.get(m);
    if (on === !!was) continue;
    if (on) {
      kept.set(m, { normalMap: m.normalMap, glossMap: m.glossMap, aoMap: m.aoMap, metalnessMap: m.metalnessMap, useMetalness: m.useMetalness, useSkybox: m.useSkybox, specular: m.specular.clone() });
      m.normalMap = m.glossMap = m.aoMap = m.metalnessMap = null;
      m.useMetalness = m.useSkybox = false;
      m.specular = new pc.Color(0, 0, 0);
    } else { Object.assign(m, was); kept.delete(m); }
    m.update();
  }
}
