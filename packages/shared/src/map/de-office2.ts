import { type Vec3, vec3 } from '../math/vec3.ts';
import { boxBrush, prismBrush } from '../physics/brush.ts';
import { CEILING, lift, type Piece, type PieceKind, pieceBrushes, place, seats, type Soffit, soffitBrushes, stadium, WALL } from './furniture.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_office2: one floor of a real office, after photographs and a film of it, as one straight line, its left and right sides alike. From the
 * reception (CT, north) one walks through the lounge, past four cabins with round-cornered windows, two on either side, and along the desk
 * rows to the desk shaped like a lying 8 (T, south). The first cabin on the left is A, the first on the right is B.
 */
const HALL = '#...............#', TAN = 'T...............T', END = '#################', MID = 8.5;
const ROWS = [END, HALL, HALL, HALL, HALL, '#......%%%......#', ...Array<string>(21).fill(HALL), ...Array<string>(8).fill(TAN), END];
/** The cabins: where they begin, the wall between them, where they end, and their front along the hall. */
const CABINS = { r0: 12.5, r1: 16.5, r2: 20.5, front: 6 } as const;
/** Walls end above the ceiling, which hides their coping. */
const OVER = CEILING + 32;
/** An opening in a cabin wall, in cells along it. */
type Hole = readonly [kind: 'window' | 'door', from: number, to: number];

export function buildOffice2(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'wallwhite', roofTop: 240,
    floors: { '.': { y: 0, mat: 'marble', roof: CEILING } },
    walls: { '#': { mats: ['wallwhite'], h: 240 }, '%': { mats: ['walltan'], h: 240 }, T: { mats: ['walltan'], h: 240 } },
  });
  const pieces: Piece[] = [], X = (c: number) => l.X(c), Z = (r: number) => l.Z(r);
  const put = (kind: PieceKind, c: number, r: number, yaw = 0, n?: number): Piece => { const p: Piece = { kind, x: X(c), z: Z(r), yaw, ...(n ? { n } : {}) }; pieces.push(p); return p; };
  /** Chairs at a desk, each turned a little; `skip` leaves some out. */
  const sit = (p: Piece, kind: 'chair' | 'cafeChair' = 'chair', skip: number[] = []): void => {
    seats(p).forEach((s, i) => {
      if (skip.includes(i)) return;
      const [x, z] = place(p, s.x, s.z), k = ((Math.round(x) * 31 + Math.round(z) * 17 + i * 7) % 11) - 5;
      pieces.push({ kind, x, z, yaw: p.yaw + s.yaw + k * 5 });
    });
  };
  /** The same on the left and on the right; `s` is 1 on the left. */
  const both = (f: (at: (c: number) => number, s: 1 | -1) => void): void => { f((c) => c, 1); f((c) => 2 * MID - c, -1); };

  /** Thin wall with windows and doorways, from the floor to the ceiling: at row `q` from cell `a` to `b`, or at cell `q` along the rows. */
  const wall = (across: boolean, q: number, a: number, b: number, mat: string, holes: readonly Hole[]): void => {
    const T = WALL.thick / 2, U = across ? X : Z, part = (u0: number, u1: number, y0: number, y1: number) => { if (u1 - u0 > 0.5) l.brushes.push(across ? boxBrush(u0, y0, Z(q) - T, u1, y1, Z(q) + T, mat) : boxBrush(X(q) - T, y0, u0, X(q) + T, y1, u1, mat)); };
    // Walls along the hall close the corners.
    let u = U(a) - (across ? 0 : T);
    const end = U(b) + (across ? 0 : T), list = holes.map(([kind, c0, c1]) => ({ kind, u0: Math.min(U(c0), U(c1)), u1: Math.max(U(c0), U(c1)) })).sort((p, r) => p.u0 - r.u0);
    for (const { kind, u0, u1 } of list) {
      part(u, u0, 0, OVER);
      if (kind === 'window') { part(u0, u1, 0, WALL.sill); part(u0, u1, WALL.top, CEILING); } else part(u0, u1, WALL.door, CEILING);
      const m = (u0 + u1) / 2;
      pieces.push({ kind, x: across ? m : X(q), z: across ? Z(q) : m, yaw: across ? 0 : 90, n: u1 - u0 });
      u = u1;
    }
    part(u, end, 0, OVER);
  };

  put('eight', MID, 30); sit(pieces[0]);
  put('counter', MID, 1.4, 0, 220); put('counter', MID, 34.72, 180, 300);
  sit(put('roundTable', MID, 9), 'cafeChair');
  both((at, s) => {
    // Entry with the lounge.
    sit(put('roundTable', at(3.4), 3), 'cafeChair', [s > 0 ? 1 : 2]); put('pot', at(1.4), 1.4); put('pot', at(6.6), 5.5); put('pot', at(1.4), 6.4);
    put('tree', at(5.2), 9); put('fins', at(2.1), 8.8, 90 * s, 5); put('bench', at(5.25), 8.8, -90 * s); put('arch', at(2.1), 10.75, 90 * s); put('sculpture', at(6.4), 6.7);
    // A screen of gold and silver balls on either side of the way in from the lounge.
    put('balls', at(6.62), 12.3);
    // Cabin walls. `edge` is the wall's end short of the front, whose thickness closes the corner.
    const { r0, r1, r2, front } = CABINS, edge = front - WALL.thick / 256, span = (q: number, mat: string, holes: readonly Hole[]) => { const [a, b] = [at(1), at(edge)].sort((p, r) => p - r); wall(true, q, a, b, mat, holes.map(([k, c0, c1]): Hole => [k, at(c0), at(c1)])); };
    for (const r of [r0, r2]) span(r, 'walltan', [['window', 1.35, 3.2], ['door', 3.5, 4.7]]);
    span(r1, 'wallwhite', [['door', 4.65, 5.75]]);
    wall(false, at(front), r0, r2, 'walltan', [r0, r1].flatMap((r): Hole[] => [['window', r + 0.3, r + 1.35], ['door', r + 1.5, r + 2.55], ['window', r + 2.7, r + 3.75]]));
    // First cabin: an office with a desk and shelves. Second cabin: a meeting table.
    put('shelf', at(1), 14.5, 90 * s); put('counter', at(2.15), 14.5, 90 * s, 120); pieces.push({ kind: 'chair', x: X(at(1.62)), z: Z(14.4), yaw: 90 * s + 8 }); put('pot', at(5.6), 12.85);
    sit(put('meetingTable', at(3), 18.6), 'chair', [s > 0 ? 2 : 0]); put('pot', at(5.6), 20.1); put('pot', at(1.4), 16.95);
    // Desk rows run along the hall, two on either side. The chairs left out keep the aisles open.
    [[2.8, 22.4], [5.55, 22.4], [2.8, 24.75], [5.55, 24.75]].forEach(([c, r], i) => sit(put('pod', at(c), r, 90, 3), 'chair', [[1], [4], [5], [0]][i]));
    put('pot', at(1.4), 34.6); put('shelf', at(1), 32.6, 90 * s); put('pot', at(3.75), 26.95);
  });

  // Free-standing panels between the desk rows and the 8.
  both((at) => { const a = X(at(1)), b = X(at(3.4)); l.brushes.push(boxBrush(Math.min(a, b), 0, Z(26.9), Math.max(a, b), OVER, Z(27.1), 'walltan')); });

  // Carpet under the trees and the table: thinner than a step.
  const rugA = vec3(X(5.4), 0, Z(9)), rugB = vec3(X(11.6), 0, Z(9)), RUG = 176;
  l.brushes.push(prismBrush(stadium(rugA, rugB, RUG), -4, 1, 'carpet'));
  const onRug = (p: Vec3) => Math.hypot(p.x - Math.max(rugA.x, Math.min(rugB.x, p.x)), p.z - rugA.z) < RUG + 30;

  // Ceilings: ovals over the lounge and over the 8, white beams across the desk rows.
  const soffit = (r0: number, r1: number, rx: number, rz: number, band: string): Soffit => ({ x0: X(1), z0: Z(r0), x1: X(16), z1: Z(r1), cx: X(MID), cz: (Z(r0) + Z(r1)) / 2, rx, rz, y: 184, band, mat: 'ceiltan' });
  const soffits = [{ ...soffit(6, 12, 850, 325, 'slatwood'), along: true }, soffit(27, 33, 690, 330, 'slatwood')];
  for (const s of soffits) l.brushes.push(...soffitBrushes(s));
  for (const [r, c0, c1] of [[5.85, 1, 16], [12, 1, 16], [26.85, 1, 16], [33, 1, 16]]) l.brushes.push(boxBrush(X(c0), 184, Z(r), X(c1), CEILING, Z(r + 0.15), 'ceiltan'));
  for (const r of [23.75, 26.1]) l.brushes.push(boxBrush(X(1), 186, Z(r) - 14, X(16), CEILING, Z(r) + 14, 'wallwhite'));
  both((at) => { const a = X(at(1)), b = X(at(1.55)); l.brushes.push(boxBrush(Math.min(a, b), 178, Z(21), Math.max(a, b), CEILING, Z(26.85), 'ceiltan')); });
  for (const p of pieces) l.brushes.push(...pieceBrushes(p));

  const lamps: Lamp[] = [], white: Lamp['color'] = [1, 0.96, 0.91], warm: Lamp['color'] = [1, 0.8, 0.54];
  const lamp = (c: number, r: number, kind: Lamp['kind'] = 'down', color = white, y = CEILING): void => { lamps.push({ pos: vec3(X(c), y - 8, Z(r)), kind, color }); };
  for (const s of soffits) for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * 2 * Math.PI; lamp(MID + (Math.cos(a) * s.rx * 0.76) / 128, (s.cz - Z(0)) / 128 + (Math.sin(a) * s.rz * 0.76) / 128); }
  lamp(MID, 8.2); lamp(MID, 9.9); lamp(MID, 30);
  both((at) => {
    for (const [c, r] of [[1.6, 6.5], [1.6, 11.4], [1.6, 28], [1.6, 32]]) lamp(at(c), r, 'down', white, 184);
    lamp(at(7), 30);
    for (let i = 0; i < 4; i++) lamp(at(5.2) + Math.cos(i * 1.571 + 0.6) * 0.72, 9 + Math.sin(i * 1.571 + 0.6) * 0.72, 'cove', warm);
    // Spots over the desks, lamps over the aisles.
    for (const r of [21.75, 22.95, 24.3, 25.4]) for (const c of [2.8, 5.55]) lamp(at(c), r, 'spot', white, 202);
    for (const [c, r] of [[2.4, 2], [5.4, 2], [2.4, 4.4], [5.4, 4.4], [2.2, 13.5], [4.7, 13.5], [2.2, 15.5], [4.7, 15.5], [2.2, 17.5], [4.7, 17.5], [2.2, 19.5], [4.7, 19.5], [7.2, 13.4], [7.2, 16.5], [7.2, 19.6], [4.2, 22.4], [4.2, 24.9], [4, 34], [6.8, 34]]) lamp(at(c), r);
  });
  for (const r of [2.8, 21.5, 23.1, 25]) lamp(MID, r);

  const mirror = (list: [number, number][]) => list.flatMap(([c, r]): [number, number][] => [[c, r], [2 * MID - c, r]]), T = WALL.thick / 256;
  const map = l.finish({
    name: 'de_office2', theme: 'office', sunDir: vec3(0.3, 0.9, 0.3), view: { pos: vec3(X(MID), 150, Z(26.3)), yaw: 180, pitch: -17 },
    T: [[7.1, 34], [7.8, 33.4], [8.5, 34], [9.2, 33.4], [9.9, 34]], CT: [[7.1, 2.5], [7.8, 3.1], [8.5, 2.5], [9.2, 3.1], [9.9, 2.5]],
    A: [1.1, 12.6, 5.9, 16.4], B: [11.1, 12.6, 15.9, 16.4],
    spots: [[8.5, 11.4], [8.5, 7], [8.5, 14.5], [8.5, 18.5], [8.5, 21.6], [8.5, 23.8], [8.5, 26.6], ...mirror([[3.6, 14.5], [4.2, 13.2], [3, 15.6], [5.2, 15.4], [5, 18.4], [1.7, 17.7], [4.1, 11.6], [7, 14.5], [7, 18.5], [6.9, 30], [4.2, 21.3], [1.6, 23.6], [4.2, 23.6], [7, 23.6], [5.2, 27.4], [1.6, 30], [5.6, 33], [2, 4.6], [3.9, 7.2]])],
    lanes: [[3.4, 13.4, 4.6, 13.4], [12.4, 13.4, 13.6, 13.4], [7.4, 14.5, 9.6, 14.5], [7.4, 21.2, 9.6, 21.2], [7.4, 26.6, 9.6, 26.6]],
    signs: [
      { text: 'A', c: 5.35, r: CABINS.r0 - T, y: 112, yaw: 180, arrow: 'right' }, { text: 'B', c: 11.65, r: CABINS.r0 - T, y: 112, yaw: 180, arrow: 'left' },
      { text: 'A', c: 5.35, r: CABINS.r2 + T, y: 112, yaw: 0, arrow: 'left' }, { text: 'B', c: 11.65, r: CABINS.r2 + T, y: 112, yaw: 0, arrow: 'right' },
    ],
    lamps,
  });
  for (const h of map.hotspots!) if (onRug(h)) Object.assign(h, lift(h, 1));
  return { ...map, pieces, soffits };
}
