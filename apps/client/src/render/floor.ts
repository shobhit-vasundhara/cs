import { CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { vec3 } from '@sandline/shared/math/vec3.ts';

/** Where to start looking down from: under the open sky's walls, then under tunnel roofs of either level. */
const STARTS = [120, 40, -10];

/** Things that stand on the ground or hang above it, by material. */
const LOOSE = new Set(['crate', 'door', 'steel', 'rust', 'yellow', 'metal', 'plate', 'roofing', 'blue', 'red', 'green', 'blueframe', 'redframe', 'greenframe', 'box', 'idol', 'case', 'pod', 'podframe', 'tank', 'tankframe']);

/**
 * Ground at a point: its height and whether it is level. `null` inside solid walls. Crates, doors and props do not count:
 * the wall behind them has to reach the floor too.
 */
export function groundAt(map: MapDef): (x: number, z: number) => { y: number; level: boolean } | null {
  const world = new CollisionWorld(map.brushes.filter((b) => !b.invisible && !LOOSE.has(b.material)));
  const tr = createTrace(), zero = vec3();
  return (x, z) => {
    for (const y of STARTS) {
      world.trace(vec3(x, y, z), vec3(x, -200, z), zero, zero, tr);
      if (!tr.startSolid) return tr.fraction < 1 ? { y: tr.endPos.y, level: tr.normal.y > 0.99 } : null;
    }
    return null;
  };
}
