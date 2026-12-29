import { vec3 } from '../math/vec3.ts';
import { type Brush, boxBrush, convexBrush } from '../physics/brush.ts';

/**
 * A stone arch over an opening: a lintel block plus curved spandrels built
 * from convex slices (real brushes, so bullets and movement match the look).
 *
 * The opening spans [u0, u1] across the passage; the arch is `depth` thick
 * along the passage, from w0. `axis` 'x' means the passage runs along X
 * (so u is Z); 'z' means it runs along Z (u is X). The curve springs at
 * `spring` and peaks at `crown`; the lintel fills from `crown` to `top`.
 */
export function archBrushes(
  axis: 'x' | 'z', u0: number, u1: number, w0: number, depth: number,
  spring: number, crown: number, top: number, material = 'trim', slices = 5,
): Brush[] {
  const out: Brush[] = [];
  const w1 = w0 + depth;
  const P = (u: number, y: number, w: number) => (axis === 'z' ? vec3(u, y, w) : vec3(w, y, u));
  if (top > crown) {
    out.push(axis === 'z' ? boxBrush(u0, crown, w0, u1, top, w1, material) : boxBrush(w0, crown, u0, w1, top, u1, material));
  }
  const uc = (u0 + u1) / 2, r = (u1 - u0) / 2, h = crown - spring;
  const curve = (u: number) => spring + h * Math.sqrt(Math.max(0, 1 - ((u - uc) / r) ** 2));
  for (const side of [-1, 1]) {
    for (let i = 0; i < slices; i++) {
      // Slices from the jamb toward the centre; skip the near-flat crown slice.
      const a = uc + side * r * (1 - i / slices), b = uc + side * r * (1 - (i + 1) / slices);
      const ya = curve(a), yb = curve(b);
      if (crown - Math.max(ya, yb) < 1) continue;
      const pts = [P(a, ya, w0), P(b, yb, w0), P(b, crown, w0), P(a, crown, w0), P(a, ya, w1), P(b, yb, w1), P(b, crown, w1), P(a, crown, w1)];
      out.push(convexBrush(pts, [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]], material));
    }
  }
  return out;
}
