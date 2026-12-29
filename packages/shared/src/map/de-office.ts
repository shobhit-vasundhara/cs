import { type Vec3, vec3 } from '../math/vec3.ts';
import { boxBrush, prismBrush } from '../physics/brush.ts';
import { CEILING, lift, type Piece, type PieceKind, pieceBrushes, place, seats, type Soffit, soffitBrushes, stadium } from './furniture.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_office: one floor of a real office, after photographs of it. B is the hall with the round desks, A the lounge with
 * the tree columns, and mid the rows of desks between them. A cabin (west) and a meeting room (east) give a second way
 * from mid to the long corridors. CTs start at the reception in the north, Ts in the pantry in the south.
 */
const ROWS = [
  '#############################', // 0
  '###########.......###########', // 1
  '#.........#.......#.........#', // 2
  '#.........D.......D.........#', // 3
  '#.........D.......D.........#', // 4
  '#.........#..%%%..#.........#', // 5
  '#.........#..%%%..#.........#', // 6
  '#.........#.......#.........#', // 7
  '#.........D.......#.........#', // 8
  '#.........D.......#.........#', // 9
  '#.........#.......#.........#', // 10
  '#.........#.......#.........#', // 11
  '#...#######.......###DD##...#', // 12
  '#...#.....#.......#.....#...#', // 13
  '#...D.....D.......D.....#...#', // 14
  '#...#.....#.......#.....#...#', // 15
  '#...#######..%%%..#######...#', // 16
  '#...........................#', // 17
  '#...........................#', // 18
  '##########.........##########', // 19
  '#########...........#########', // 20
  '#########...........#########', // 21
  '#########...........#########', // 22
  '#############################', // 23
];

export function buildOffice(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'wallwhite', roofTop: 240,
    floors: { '.': { y: 0, mat: 'marble', roof: CEILING } },
    doors: { D: { y: 0, h: 128, top: 240, mat: 'walltan', floor: 'marble' } },
    walls: { '#': { mats: ['wallwhite'], h: 240 }, '%': { mats: ['walltan'], h: 240 } },
  });
  const pieces: Piece[] = [], X = (c: number) => l.X(c), Z = (r: number) => l.Z(r);
  const put = (kind: PieceKind, c: number, r: number, yaw = 0, n?: number): Piece => { const p: Piece = { kind, x: X(c), z: Z(r), yaw, ...(n ? { n } : {}) }; pieces.push(p); return p; };
  /** Chairs at a desk, each turned a little, as people leave them; `skip` leaves some out. */
  const sit = (p: Piece, kind: 'chair' | 'cafeChair' = 'chair', skip: number[] = []): void => {
    seats(p).forEach((s, i) => {
      if (skip.includes(i)) return;
      const [x, z] = place(p, s.x, s.z), k = ((Math.round(x) * 31 + Math.round(z) * 17 + i * 7) % 11) - 5;
      pieces.push({ kind, x, z, yaw: p.yaw + s.yaw + k * 5 });
    });
  };

  // B: the hall with the round desks.
  sit(put('roundDesk', 3.7, 4.7, 135), 'chair', [4]); sit(put('roundDesk', 7, 8.3, -45), 'chair', [1]);
  sit(put('pod', 7.7, 4, 90), 'chair', [2]); sit(put('pod', 3, 9.7), 'chair', [0]);
  put('shelf', 5.8, 2); put('pot', 9.6, 2.4); put('pot', 1.4, 2.4); put('pot', 9.5, 11.5); put('pot', 1.35, 11.3);

  // A: the lounge.
  put('tree', 21.3, 5.5); put('tree', 24.7, 8.5); sit(put('roundTable', 23, 7.1), 'cafeChair');
  put('fins', 26.25, 4.5, 90, 6); put('bench', 23.1, 4.5, 90); put('arch', 26.25, 6.75, 90);
  put('sculpture', 19.6, 10.4); put('balls', 19.5, 8.3); sit(put('pod', 27, 10, 90), 'chair', [1, 2]);
  put('pot', 21.2, 2.35); put('pot', 23.8, 2.35); put('pot', 23.6, 11.55); put('shelf', 19, 6.4, 90);

  // Mid: rows of desks.
  sit(put('pod', 13.1, 8.4), 'chair', [3]); sit(put('pod', 15.9, 8.4), 'chair', [0]);
  sit(put('pod', 13.1, 10.9), 'chair', [1]); sit(put('pod', 15.9, 10.9), 'chair', [2]);
  sit(put('pod', 13.1, 13.4), 'chair', [0, 3]); sit(put('pod', 15.9, 13.4), 'chair', [1]);

  // Reception, cabin, meeting room, corridors and pantry.
  put('counter', 14.5, 1.4, 0, 220); put('pot', 11.35, 1.35); put('pot', 17.65, 1.35);
  sit(put('roundTable', 7.4, 13.65), 'cafeChair', [1]); put('shelf', 7.5, 16, 180);
  sit(put('meetingTable', 21.4, 14.95), 'chair', [3]); put('pot', 19.35, 13.35);
  put('shelf', 1, 14.4, 90); put('counter', 3.45, 12.7, 90, 110); put('pot', 1.4, 17.5); put('counter', 27.6, 14.2, 90, 130); put('pot', 25.4, 16.4);
  put('counter', 6.4, 18.45, 90, 120); put('counter', 21.8, 17.5, 90, 120); put('pot', 27.6, 18.6); put('pot', 9.6, 17.4); put('pot', 18.6, 17.4);
  put('counter', 14.5, 22.72, 180, 300); sit(put('roundTable', 10.3, 21.5), 'cafeChair', [2]); sit(put('roundTable', 18.7, 21.5), 'cafeChair', [0]);

  // Carpet under the trees and the table: thinner than a step.
  const rugA = vec3(X(21.4), 0, Z(5.6)), rugB = vec3(X(24.6), 0, Z(8.4)), RUG = 176;
  l.brushes.push(prismBrush(stadium(rugA, rugB, RUG), -4, 1, 'carpet'));
  const onRug = (p: Vec3) => { const dx = rugB.x - rugA.x, dz = rugB.z - rugA.z, t = Math.max(0, Math.min(1, ((p.x - rugA.x) * dx + (p.z - rugA.z) * dz) / (dx * dx + dz * dz))); return Math.hypot(p.x - rugA.x - dx * t, p.z - rugA.z - dz * t) < RUG + 30; };

  // Ceilings: tan ovals over both sites, white beams across mid.
  const soffit = (c0: number, r0: number, c1: number, r1: number, rx: number, rz: number, band: string, mat: string): Soffit => ({ x0: X(c0), z0: Z(r0), x1: X(c1), z1: Z(r1), cx: (X(c0) + X(c1)) / 2, cz: (Z(r0) + Z(r1)) / 2, rx, rz, y: 184, band, mat });
  const soffits = [soffit(1, 2, 10, 12, 400, 455, 'slatwood', 'ceiltan'), soffit(19, 2, 28, 12, 500, 560, 'ceiltan', 'ceiltan')];
  for (const s of soffits) l.brushes.push(...soffitBrushes(s));
  for (const r of [7.15, 9.65, 12.15, 14.65]) l.brushes.push(boxBrush(X(11), 186, Z(r) - 14, X(18), CEILING, Z(r) + 14, 'wallwhite'));
  for (const c of [11, 17.45]) l.brushes.push(boxBrush(X(c), 178, Z(7), X(c + 0.55), CEILING, Z(16), 'ceiltan'));
  for (const p of pieces) l.brushes.push(...pieceBrushes(p));

  const lamps: Lamp[] = [], white: Lamp['color'] = [1, 0.95, 0.88], warm: Lamp['color'] = [1, 0.78, 0.5];
  const lamp = (c: number, r: number, kind: Lamp['kind'] = 'down', color = white, y = CEILING): void => { lamps.push({ pos: vec3(X(c), y - 8, Z(r)), kind, color }); };
  for (const s of soffits) {
    const c0 = (s.cx - X(0)) / 128, r0 = (s.cz - Z(0)) / 128;
    for (let i = 0; i < 10; i++) { const a = ((i + 0.5) / 10) * 2 * Math.PI; lamp(c0 + (Math.cos(a) * s.rx * 0.74) / 128, r0 + (Math.sin(a) * s.rz * 0.74) / 128); }
    for (const [x, z] of [[-4, -4.4], [4, -4.4], [-4, 4.4], [4, 4.4], [-4.15, 0], [4.15, 0]]) lamp(c0 + x, r0 + z, 'down', white, s.y);
  }
  lamp(5.5, 5.8); lamp(5.5, 8.2); lamp(23, 4.2); lamp(23.6, 9.9);
  // Light along the walls and round the crowns of the trees.
  for (const [c, r] of [[21.3, 5.5], [24.7, 8.5]]) for (let i = 0; i < 4; i++) lamp(c + Math.cos(i * 1.571 + 0.6) * 0.72, r + Math.sin(i * 1.571 + 0.6) * 0.72, 'cove', warm);
  for (const r of [8.4, 10.9, 13.4]) for (const c of [12.1, 13.9, 15.1, 16.9]) lamp(c, r, 'spot', white, 202);
  for (const [c, r] of [[12, 1.9], [14.5, 2.6], [17, 1.9], [12, 3.9], [17, 3.9], [12, 6], [17, 6], [5.8, 14.5], [8.6, 14.5], [20.2, 14.1], [22.8, 14.1], [21.5, 15.4], [2.5, 13], [2.5, 15.4], [26.5, 13], [26.5, 15.4], [12, 16.4], [17, 16.4],
    [2.5, 18], [5, 18], [7.7, 18], [10.4, 18], [13.2, 18], [15.8, 18], [18.6, 18], [21.3, 18], [24, 18], [26.5, 18], [10.6, 21.2], [12.8, 20.4], [14.5, 21.9], [16.2, 20.4], [18.4, 21.2]]) lamp(c, r);

  const map = l.finish({
    name: 'de_office', theme: 'office', sunDir: vec3(0.3, 0.9, 0.3), view: { pos: vec3(X(20.1), 84, Z(11.3)), yaw: -28, pitch: 1 },
    T: [[12.4, 21], [13.5, 20.6], [14.5, 21], [15.5, 20.6], [16.6, 21]], CT: [[12.4, 2.5], [13.5, 2.9], [14.5, 2.5], [15.5, 2.9], [16.6, 2.5]],
    A: [21.6, 3.6, 25.2, 8.6], B: [3.4, 4.4, 7.6, 8.8],
    spots: [[14.5, 4.4], [5.4, 6.6], [2, 7.4], [8.9, 6], [5.4, 10.4], [9, 3.5], [2.4, 11.2], [23.2, 5.3], [20.2, 3.6], [27.2, 3], [22.2, 9.6], [26, 8.2], [20.3, 11.4], [27, 7.4], [11.6, 9.6], [17.4, 9.7], [14.5, 12.2], [11.5, 12.2], [17.4, 14.5], [12, 15.6], [5.6, 14.5], [9.2, 14.6], [22.8, 13.6], [2.4, 16], [26.4, 14.6], [11, 18.4], [18, 18.4], [4.2, 17.6], [24.4, 18.4]],
    lanes: [[4.6, 6.6, 6.2, 6.6], [19.8, 3.2, 19.8, 4.6], [11.6, 9.7, 17.3, 9.7], [11.6, 12.2, 17.3, 12.2], [12, 18.6, 17, 18.6]],
    signs: [
      { text: 'B', c: 11, r: 7.45, y: 112, yaw: 90, arrow: 'left' }, { text: 'A', c: 18, r: 7.6, y: 112, yaw: -90, arrow: 'left' }, { text: 'B', c: 1, r: 17.9, y: 112, yaw: 90, arrow: 'right' }, { text: 'A', c: 28, r: 17.9, y: 112, yaw: -90, arrow: 'left' },
      { text: 'A', c: 18, r: 2.35, y: 112, yaw: -90, arrow: 'right' }, { text: 'B', c: 11, r: 2.35, y: 112, yaw: 90, arrow: 'left' },
    ],
    lamps,
  });
  for (const h of map.hotspots!) if (onRug(h)) Object.assign(h, lift(h, 1));
  return { ...map, pieces, soffits };
}
