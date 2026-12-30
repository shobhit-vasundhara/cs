import * as pc from 'playcanvas';
import { SHARP } from './textures.ts';

/** How much of the shading is left out: 0 nothing, 1 gloss and reflections, 2 bumps as well. */
export type Lite = 0 | 1 | 2;
type Kept = Pick<pc.StandardMaterial, 'glossMap' | 'aoMap' | 'metalnessMap' | 'normalMap' | 'useMetalness' | 'useSkybox'> & { specular: pc.Color; level: Lite };
const kept = new WeakMap<pc.StandardMaterial, Kept>();

/**
 * Plain shading for weak graphics cards. Walls and floors fill nearly all of the picture, and here they keep their
 * colours and the baked light and shadows, but give up gloss and reflections, then their bumps. Their pictures are also
 * read fewer times for each pixel, which shows only on floors far away.
 */
export function setLite(root: pc.Entity, level: Lite): void {
  const seen = new Set<pc.Material>();
  for (const r of root.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) {
    const m = mi.material as pc.StandardMaterial;
    if (!m?.lightMap || seen.has(m)) continue;
    seen.add(m);
    const was = kept.get(m);
    if (level === (was?.level ?? 0)) continue;
    if (was) { const { level: _, ...own } = was; Object.assign(m, own); kept.delete(m); }
    for (const t of [m.diffuseMap, m.normalMap]) if (t) t.anisotropy = [SHARP, 2, 1][level];
    if (level) {
      kept.set(m, { glossMap: m.glossMap, aoMap: m.aoMap, metalnessMap: m.metalnessMap, normalMap: m.normalMap, useMetalness: m.useMetalness, useSkybox: m.useSkybox, specular: m.specular.clone(), level });
      m.glossMap = m.aoMap = m.metalnessMap = null;
      if (level > 1) m.normalMap = null;
      m.useMetalness = m.useSkybox = false;
      m.specular = new pc.Color(0, 0, 0);
    }
    m.update();
  }
}
