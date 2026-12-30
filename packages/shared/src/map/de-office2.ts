import { type Vec3, vec3 } from '../math/vec3.ts';
import { boxBrush, prismBrush } from '../physics/brush.ts';
import { CEILING, lift, type Piece, type PieceKind, pieceBrushes, place, seats, type Soffit, soffitBrushes, stadium } from './furniture.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_office2: one floor of a real office, after photographs of it, as one straight line, its left and right sides alike. From the reception (CT, north) one
 * walks through the lounge, past four cabins, two on either side, and through the desk rows to the desk shaped like a
 * lying 8 (T, south). The first cabin on the left is A, the first on the right is B.
 */
const HALL = '#...............#', CABIN = '#....#.....#....#', FRONT = '#....D.....D....#', OUTER = '###DD#.....#DD###', INNER = '#DD###.....###DD#', END = '#################', MID = 8.5;
const ROWS = [END, HALL, HALL, HALL, HALL, '#......%%%......#', HALL, HALL, HALL, HALL, HALL, HALL, OUTER, CABIN, FRONT, CABIN, INNER, CABIN, FRONT, CABIN, OUTER, ...Array<string>(14).fill(HALL), END];

export function buildOffice2(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'wallwhite', roofTop: 240,
    floors: { '.': { y: 0, mat: 'marble', roof: CEILING } },
    doors: { D: { y: 0, h: 128, top: 240, mat: 'walltan', floor: 'marble' } },
    walls: { '#': { mats: ['wallwhite'], h: 240 }, '%': { mats: ['walltan'], h: 240 } },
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

  put('eight', MID, 30); sit(pieces[0]);
  put('counter', MID, 1.4, 0, 220); put('counter', MID, 34.72, 180, 300);
  sit(put('roundTable', MID, 9), 'cafeChair');
  both((at, s) => {
    // Entry with the lounge.
    sit(put('roundTable', at(3.4), 3), 'cafeChair', [s > 0 ? 1 : 2]); put('pot', at(1.4), 1.4); put('pot', at(6.6), 5.5); put('pot', at(1.4), 6.4);
    put('tree', at(5.2), 9); put('fins', at(2.1), 8.8, 90 * s, 5); put('bench', at(5.25), 8.8, -90 * s); put('arch', at(2.1), 10.75, 90 * s); put('sculpture', at(6.4), 6.7);
    // First cabin: an office with a desk and shelves. Second cabin: a meeting table.
    put('shelf', at(1), 14.5, 90 * s); put('counter', at(2.15), 14.5, 90 * s, 120); pieces.push({ kind: 'chair', x: X(at(1.62)), z: Z(14.4), yaw: 90 * s + 8 }); put('pot', at(4.6), 13.35);
    sit(put('meetingTable', at(2.8), 18.5), 'chair', [s > 0 ? 2 : 0]); put('pot', at(4.65), 19.65);
    put('pot', at(6.35), 16.5);
    // Desk rows. The left out chairs keep the aisles open.
    sit(put('pod', at(2.8), 22.6), 'chair', [s > 0 ? 0 : 1]); sit(put('pod', at(5.9), 22.6), 'chair', [s > 0 ? 2 : 3]);
    sit(put('pod', at(2.8), 24.9), 'chair', [s > 0 ? 3 : 2]); sit(put('pod', at(5.9), 24.9), 'chair', [s > 0 ? 1 : 0]);
    put('balls', at(4.35), 23.8); put('balls', at(4.6), 27);
    put('pot', at(1.4), 34.6); put('shelf', at(1), 32.6, 90 * s);
  });

  // Free-standing panels between the desk rows and the 8.
  both((at) => { const a = X(at(1)), b = X(at(3.4)); l.brushes.push(boxBrush(Math.min(a, b), 0, Z(26.9), Math.max(a, b), 240, Z(27.1), 'walltan')); });

  // Carpet under the trees and the table: thinner than a step.
  const rugA = vec3(X(5.4), 0, Z(9)), rugB = vec3(X(11.6), 0, Z(9)), RUG = 176;
  l.brushes.push(prismBrush(stadium(rugA, rugB, RUG), -4, 1, 'carpet'));
  const onRug = (p: Vec3) => Math.hypot(p.x - Math.max(rugA.x, Math.min(rugB.x, p.x)), p.z - rugA.z) < RUG + 30;

  // Ceilings: ovals over the lounge and over the 8, white beams across the desk rows.
  const soffit = (r0: number, r1: number, rx: number, rz: number, band: string): Soffit => ({ x0: X(1), z0: Z(r0), x1: X(16), z1: Z(r1), cx: X(MID), cz: (Z(r0) + Z(r1)) / 2, rx, rz, y: 184, band, mat: 'ceiltan' });
  const soffits = [soffit(6, 12, 850, 325, 'ceiltan'), soffit(27, 33, 690, 330, 'slatwood')];
  for (const s of soffits) l.brushes.push(...soffitBrushes(s));
  for (const [r, c0, c1] of [[5.85, 1, 16], [12, 6, 11], [26.85, 1, 16], [33, 1, 16]]) l.brushes.push(boxBrush(X(c0), 184, Z(r), X(c1), CEILING, Z(r + 0.15), 'ceiltan'));
  for (const r of [23.75, 26.1]) l.brushes.push(boxBrush(X(1), 186, Z(r) - 14, X(16), CEILING, Z(r) + 14, 'wallwhite'));
  both((at) => { const a = X(at(1)), b = X(at(1.55)); l.brushes.push(boxBrush(Math.min(a, b), 178, Z(21), Math.max(a, b), CEILING, Z(26.85), 'ceiltan')); });
  for (const p of pieces) l.brushes.push(...pieceBrushes(p));

  const lamps: Lamp[] = [], white: Lamp['color'] = [1, 0.95, 0.88], warm: Lamp['color'] = [1, 0.78, 0.5];
  const lamp = (c: number, r: number, kind: Lamp['kind'] = 'down', color = white, y = CEILING): void => { lamps.push({ pos: vec3(X(c), y - 8, Z(r)), kind, color }); };
  for (const s of soffits) for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * 2 * Math.PI; lamp(MID + (Math.cos(a) * s.rx * 0.76) / 128, (s.cz - Z(0)) / 128 + (Math.sin(a) * s.rz * 0.76) / 128); }
  lamp(MID, 8.2); lamp(MID, 9.9); lamp(MID, 30);
  both((at) => {
    for (const [c, r] of [[1.6, 6.5], [1.6, 11.4], [1.6, 28], [1.6, 32]]) lamp(at(c), r, 'down', white, 184);
    lamp(at(7), 30);
    for (let i = 0; i < 4; i++) lamp(at(5.2) + Math.cos(i * 1.571 + 0.6) * 0.72, 9 + Math.sin(i * 1.571 + 0.6) * 0.72, 'cove', warm);
    for (const r of [22.6, 24.9]) for (const c of [2.8, 4.35, 5.9]) lamp(at(c), r, 'spot', white, 202);
    for (const [c, r] of [[2.4, 2], [5.4, 2], [2.4, 4.4], [5.4, 4.4], [2, 14], [3.9, 15], [2, 18], [3.9, 19], [7.2, 13.4], [7.2, 16.5], [7.2, 19.6], [4, 34], [6.8, 34]]) lamp(at(c), r);
  });
  for (const r of [2.8, 22.6, 24.9]) lamp(MID, r);

  const mirror = (list: [number, number][]) => list.flatMap(([c, r]): [number, number][] => [[c, r], [2 * MID - c, r]]);
  const map = l.finish({
    name: 'de_office2', theme: 'office', sunDir: vec3(0.3, 0.9, 0.3), view: { pos: vec3(X(MID), 150, Z(26.3)), yaw: 180, pitch: -17 },
    T: [[7.1, 34], [7.8, 33.4], [8.5, 34], [9.2, 33.4], [9.9, 34]], CT: [[7.1, 2.5], [7.8, 3.1], [8.5, 2.5], [9.2, 3.1], [9.9, 2.5]],
    A: [1.1, 13.1, 4.9, 15.9], B: [12.1, 13.1, 15.9, 15.9],
    spots: [[8.5, 11.4], [8.5, 7], [8.5, 14.5], [8.5, 18.5], [8.5, 21.6], [8.5, 23.8], [8.5, 26.6], ...mirror([[3.4, 14.5], [4, 13.6], [2.7, 15.4], [4.4, 18.4], [1.7, 17.5], [4, 11.4], [6.8, 14.5], [6.8, 18.5], [6.9, 30], [4, 21.6], [1.5, 23.8], [7.4, 23.8], [3.9, 27.6], [1.6, 30], [5.6, 33], [2, 4.6], [3.9, 7.2]])],
    lanes: [[3, 13.6, 4.2, 13.6], [12.8, 13.6, 14, 13.6], [7.2, 14.5, 9.8, 14.5], [7.2, 21.6, 9.8, 21.6], [7.2, 26.6, 9.8, 26.6]],
    signs: [
      { text: 'A', c: 5.5, r: 12, y: 112, yaw: 180, arrow: 'right' }, { text: 'B', c: 11.5, r: 12, y: 112, yaw: 180, arrow: 'left' },
      { text: 'A', c: 5.5, r: 21, y: 112, yaw: 0, arrow: 'left' }, { text: 'B', c: 11.5, r: 21, y: 112, yaw: 0, arrow: 'right' },
    ],
    lamps,
  });
  for (const h of map.hotspots!) if (onRug(h)) Object.assign(h, lift(h, 1));
  return { ...map, pieces, soffits };
}
