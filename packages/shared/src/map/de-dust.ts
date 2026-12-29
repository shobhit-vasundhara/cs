import { vec3 } from '../math/vec3.ts';
import { type Brush, boxBrush, rampBrush, type RampDir } from '../physics/brush.ts';
import { type GridSpec, cellX, cellZ, mergeCells, rectBrush, validateGrid } from './grid-builder.ts';
import type { MapDef, SpawnPoint, BotLane, Zone } from './types.ts';
import { type PropPlacement, propBrush } from './props.ts';
import { archBrushes } from './arches.ts';

/**
 * de_dust2: the layout, scale and height levels of the classic, rebuilt by hand. No part of the original file is used.
 * T spawn, top mid, the upper tunnels, long and the catwalk are on the upper level. Mid runs down to the CT half,
 * which lies 96 units lower with B and the CT spawn. A stands on a platform above long, and the bridge from short to A
 * crosses over the way from the CT spawn to A and long.
 * One cell = 128 units. North (-Z) is up.
 *
 * Legend:
 *   # wall               . upper level              p upper level, T spawn
 *   , lower level        b lower level, B site      a A platform
 *   t upper tunnel       l lower tunnel             k bridge, open below
 *   d mid doors          D B doors                  L long doors           w B window
 *   1..7 slopes, see SLOPES
 */
const GRID: GridSpec = {
  cell: 128,
  originX: -2304,
  originZ: -2304,
  rows: [
    '####################################', // 0
    '####################################', // 1
    '##bbbbbbb###########################', // 2
    '##bbbbbbb###############aaaaaaaaaa##', // 3
    '##bbbbbbb#########,,,,##aaaaaaaaaa##', // 4
    '##bbbbbbbw,,,,####,,,,##aaaaaaaaaa##', // 5
    '##bbbbbbb#,,,,####,,,,aaaaaaaaaaaa##', // 6
    '##bbbbbbb#,,,,,,,,,,,,aaaaaaaaaaaa##', // 7
    '##bbbbbbbD,,,,,,,,,,,,aaaaaaaaa444##', // 8
    '##bbbbbbbD,,,,,,,,,,,,kk,,,666....##', // 9
    '##bbbbbbb######dd#,,,,kk,,,666....##', // 10
    '##bbbbbbb######,,,####55######....##', // 11
    '###11##########,,,####..#####....###', // 12
    '###11##########,,,####..#####....###', // 13
    '###11##########,,,......#####....###', // 14
    '###ttt#######ll,,,......#####....###', // 15
    '###ttt#######ll,,,..#########....###', // 16
    '###ttttttt222ll333..#########....###', // 17
    '###ttttttt222ll333..#########....###', // 18
    '###ttttttt#####333..#########....###', // 19
    '###ttttttt####......#####...#....###', // 20
    '########tt####..........L...L....###', // 21
    '########.....#..........L...L....###', // 22
    '########................#...#7777###', // 23
    '########................#####7777###', // 24
    '########.....#....##....#####,,,,###', // 25
    '########.....#....##....#####,,,,###', // 26
    '########.....#....##...#############', // 27
    '##########ppppppppppppp#############', // 28
    '##########ppppppppppppp#############', // 29
    '##########ppppppppppppp#############', // 30
    '##########ppppppppppppp#############', // 31
    '##########ppppppppppppp#############', // 32
    '##########ppppppppppppp#############', // 33
    '####################################', // 34
    '####################################', // 35
  ],
};

const HI = 0, LOW = -96, SITE_A = 32, BOTTOM = -128;
const WALL_H = 288;
const BORDER_H = 400;
const TUNNEL_CEIL = 144, LOW_CEIL = 48;
const DOOR_H = 176;

/** Floor height and material of each flat cell. */
const FLOOR: Record<string, [number, string]> = {
  '.': [HI, 'sand'], p: [HI, 'sand'], t: [HI, 'sand'], L: [HI, 'paving'], ',': [LOW, 'sand'], l: [LOW, 'sand'], k: [LOW, 'sand'],
  b: [LOW, 'paving'], d: [LOW, 'paving'], D: [LOW, 'paving'], a: [SITE_A, 'paving'],
};
/** Slopes: low end, high end, the way they rise, whether a tunnel roof covers them. */
const SLOPES: Record<string, [number, number, RampDir, boolean]> = {
  1: [LOW, HI, '+z', true], // upper tunnel down to B
  2: [LOW, HI, '-x', true], // lower tunnel
  3: [LOW, HI, '+z', false], // mid
  4: [HI, SITE_A, '-z', false], // long up to A
  5: [HI, SITE_A, '-z', false], // short up to the bridge
  6: [LOW, HI, '+x', false], // CT way up to long
  7: [LOW, HI, '-z', false], // pit
};
const WALL_MATS = ['sandstone', 'clay', 'sandstone', 'plaster', 'clay'];

const X = (c: number) => cellX(GRID, c);
const Z = (r: number) => cellZ(GRID, r);

export function buildDust(): MapDef {
  validateGrid(GRID);
  const b: Brush[] = [];
  const rows = GRID.rows;
  const isBorder = (c: number, r: number) => r < 2 || r >= rows.length - 2 || c < 2 || c >= rows[0].length - 2;

  // Floors. Raised ones are a stone block with a thin layer on top, so their edges look built.
  for (const [ch, rects] of mergeCells(GRID, (c) => (c === 'p' ? '.' : FLOOR[c] ? c : null))) {
    const [y, mat] = FLOOR[ch];
    for (const rc of rects) {
      if (y === LOW) b.push(rectBrush(GRID, rc, BOTTOM, y, mat));
      else b.push(rectBrush(GRID, rc, BOTTOM, y - 8, 'stonewall'), rectBrush(GRID, rc, y - 8, y, mat));
    }
  }
  for (const [ch, rects] of mergeCells(GRID, (c) => (SLOPES[c] ? c : null))) {
    const [y0, y1, dir, roof] = SLOPES[ch];
    for (const rc of rects) {
      b.push(rectBrush(GRID, rc, BOTTOM, y0, 'sandstone'));
      b.push(rampBrush(X(rc.c0), y0, Z(rc.r0), X(rc.c1 + 1), y1, Z(rc.r1 + 1), dir, ch === '4' || ch === '5' ? 'paving' : 'sand'));
      if (roof) b.push(rectBrush(GRID, rc, TUNNEL_CEIL, WALL_H, 'sandstone'));
    }
  }
  // Bridge from short to A.
  for (const rc of mergeCells(GRID, (c) => (c === 'k' ? c : null)).get('k') ?? []) b.push(rectBrush(GRID, rc, SITE_A - 16, SITE_A, 'paving'));

  // Buildings and border walls. Material varies per building for a lived-in look.
  let n = 0;
  for (const [key, rects] of mergeCells(GRID, (ch, c, r) => (ch !== '#' ? null : isBorder(c, r) ? 'border' : 'bldg'))) {
    for (const rc of rects) {
      if (key === 'border') b.push(rectBrush(GRID, rc, BOTTOM, BORDER_H, 'sandstone'));
      else b.push(rectBrush(GRID, rc, BOTTOM, WALL_H + ((n * 37) % 3) * 32, WALL_MATS[n++ % WALL_MATS.length]));
    }
  }
  // Tunnel roofs.
  for (const [ch, rects] of mergeCells(GRID, (c) => (c === 't' || c === 'l' ? c : null))) {
    for (const rc of rects) b.push(rectBrush(GRID, rc, ch === 't' ? TUNNEL_CEIL : LOW_CEIL, WALL_H, 'sandstone'));
  }
  // The window from B to the CT side: a sill to climb and a lintel.
  for (const rc of mergeCells(GRID, (c) => (c === 'w' ? c : null)).get('w') ?? []) {
    b.push(rectBrush(GRID, rc, BOTTOM, LOW + 56, 'clay'), rectBrush(GRID, rc, LOW + 168, WALL_H, 'clay'));
  }
  // Door lintels, and heavy wooden leaves.
  const door = (x0: number, z0: number, x1: number, z1: number, y: number) => b.push(boxBrush(x0, y, z0, x1, y + DOOR_H - 4, z1, 'door'));
  for (const [key, rects] of mergeCells(GRID, (ch) => (ch === 'd' || ch === 'D' || ch === 'L' ? ch : null))) {
    for (const rc of rects) {
      const y = FLOOR[key][0], x0 = X(rc.c0), x1 = X(rc.c1 + 1), z0 = Z(rc.r0), z1 = Z(rc.r1 + 1), leaf = 112;
      b.push(rectBrush(GRID, rc, y + DOOR_H, WALL_H, 'sandstone'));
      if (key === 'd') { // nearly shut: the famous gap
        door(x0, z0 + 56, x0 + 84, z0 + 64, y); door(x1 - 84, z0 + 72, x1, z0 + 80, y);
      } else if (key === 'D') { // one shut, one open
        door(x0 + 56, z0, x0 + 64, z0 + 104, y); door(x1, z1 - 8, x1 + leaf, z1, y);
      } else {
        door(x1, z0, x1 + leaf, z0 + 6, y); door(x1, z1 - 6, x1 + leaf, z1, y);
      }
    }
  }

  // --- Arches over doorways and tunnel mouths.
  const low = (a: number) => LOW + a;
  b.push(...archBrushes('z', X(15), X(17), Z(10) + 32, 64, low(116), low(DOOR_H), low(DOOR_H))); // mid doors
  b.push(...archBrushes('x', Z(8), Z(10), X(9) + 32, 64, low(116), low(DOOR_H), low(DOOR_H))); // B doors
  b.push(...archBrushes('x', Z(21), Z(23), X(24) + 32, 64, 116, DOOR_H, DOOR_H)); // long doors
  b.push(...archBrushes('x', Z(21), Z(23), X(28) + 32, 64, 116, DOOR_H, DOOR_H));
  b.push(...archBrushes('z', X(3), X(5), Z(12), 32, 96, TUNNEL_CEIL, TUNNEL_CEIL)); // tunnel mouth at B
  b.push(...archBrushes('x', Z(15), Z(17), X(15) - 32, 32, 8, LOW_CEIL, LOW_CEIL)); // lower tunnel at mid
  b.push(...archBrushes('z', X(8), X(10), Z(22) - 32, 32, 108, TUNNEL_CEIL, TUNNEL_CEIL)); // upper tunnel
  b.push(...archBrushes('z', X(14), X(18), Z(26), 64, 150, 224, WALL_H)); // T spawn to top mid

  // --- Cover.
  const crate = (x: number, z: number, s: number, y = HI, h = s) => b.push(boxBrush(x - s / 2, y, z - s / 2, x + s / 2, y + h, z + s / 2, 'crate'));
  const block = (x0: number, z0: number, x1: number, z1: number, y: number, h: number, mat = 'sandstone') => b.push(boxBrush(x0, y, z0, x1, y + h, z1, mat));

  // Mid: xbox, the step from lower mid up to the catwalk.
  crate(X(18) - 36, Z(13) + 64, 56, LOW); crate(X(15) + 34, Z(12) + 20, 56, LOW);
  // Top mid and the way to long.
  crate(X(14) + 40, Z(20) + 40, 72); crate(X(19) + 84, Z(20) + 40, 72); crate(X(23) + 84, Z(26) + 84, 72); crate(X(23) + 84, Z(26) + 12, 56);
  // Catwalk corner and short.
  crate(X(21) + 88, Z(15) + 88, 64);
  // B: the back platform with its boxes, the big stack in the middle, boxes by the doors and under the window.
  block(X(2), Z(2), X(6), Z(4), LOW, 48, 'stonewall'); b.push(rampBrush(X(6), LOW, Z(2) + 64, X(7), LOW + 48, Z(4), '-x', 'stonewall'));
  crate(X(2) + 44, Z(2) + 44, 72, LOW + 48); crate(X(4) + 64, Z(2) + 40, 64, LOW + 48);
  crate(X(5), Z(7), 80, LOW); crate(X(5) + 80, Z(7) + 6, 64, LOW); crate(X(5), Z(7), 56, LOW + 80);
  crate(X(8) + 88, Z(6) + 88, 72, LOW); crate(X(8) + 92, Z(5) + 64, 56, LOW, 36); crate(X(8) + 84, Z(10) + 84, 80, LOW); crate(X(2) + 40, Z(8), 72, LOW, 96);
  // CT mid and the CT spawn.
  crate(X(10) + 40, Z(9) + 88, 72, LOW); crate(X(13) + 84, Z(5) + 40, 72, LOW); crate(X(17) + 88, Z(7) + 40, 64, LOW); crate(X(18) + 40, Z(10) + 88, 72, LOW);
  crate(X(21) + 88, Z(4) + 40, 72, LOW);
  // A: the default pair, the stack at the back, a box at the top of the ramp, low walls along the edge.
  crate(X(27) + 64, Z(5) + 40, 72, SITE_A); crate(X(28) + 12, Z(5) + 40, 72, SITE_A, 104); crate(X(24) + 40, Z(3) + 40, 72, SITE_A); crate(X(24) + 112, Z(3) + 36, 64, SITE_A);
  crate(X(33) + 84, Z(3) + 44, 80, SITE_A); crate(X(33) + 88, Z(7) + 30, 72, SITE_A);
  block(X(25), Z(9) - 20, X(30), Z(9), SITE_A, 40);
  block(X(24) - 20, Z(8) - 20, X(24), Z(9), SITE_A, 40);
  // Below A and the end of long.
  crate(X(24) + 40, Z(10) + 88, 72, LOW); crate(X(33) + 84, Z(11) + 84, 80); crate(X(29) + 40, Z(14) + 40, 64);
  // Long: the blue corner by the doors, a box half-way, cover in the pit.
  crate(X(29) + 44, Z(20) + 40, 80); crate(X(32) + 88, Z(18), 64); crate(X(32) + 84, Z(26) + 84, 72, LOW); crate(X(26) + 64, Z(20) + 38, 72);
  // Tunnels.
  crate(X(5) + 90, Z(15) + 40, 64); crate(X(3) + 36, Z(20) + 90, 64); crate(X(9) + 92, Z(20) + 40, 56); crate(X(14) + 92, Z(17) + 34, 56, LOW);
  // Outside the tunnels and T spawn.
  crate(X(12) + 88, Z(22) + 40, 72); crate(X(8) + 40, Z(27) + 88, 72); crate(X(10) + 44, Z(33) + 84, 72); crate(X(22) + 84, Z(31), 72, HI, 104); crate(X(22) + 84, Z(31) + 72, 72);

  // --- Detail props (CC0 models), out of the running lines.
  const props: PropPlacement[] = [
    { model: 'Barrel_01', x: X(30) + 100, y: HI, z: Z(9) + 24, yaw: 0 },
    { model: 'barrel_03', x: X(30) + 60, y: HI, z: Z(9) + 24, yaw: 90 },
    { model: 'Barrel_01', x: X(2) + 24, y: LOW, z: Z(11) + 100, yaw: 0 },
    { model: 'barrel_03', x: X(2) + 60, y: LOW, z: Z(11) + 104, yaw: 0 },
    { model: 'Barrel_01', x: X(14) + 24, y: HI, z: Z(24) + 100, yaw: 0 },
    { model: 'Barrel_01', x: X(25) + 24, y: HI, z: Z(23) + 100, yaw: 0 },
    { model: 'barrel_03', x: X(25) + 62, y: HI, z: Z(23) + 102, yaw: 0 },
    { model: 'Barrel_01', x: X(13) + 100, y: LOW, z: Z(9) + 104, yaw: 0 },
    { model: 'cement_bag', x: X(29) + 24, y: LOW, z: Z(26) + 60, yaw: 0 },
    { model: 'cement_bag', x: X(29) + 24, y: LOW, z: Z(26) + 98, yaw: 0 },
    { model: 'cement_bag', x: X(29) + 24, y: LOW + 9, z: Z(26) + 80, yaw: 90 },
    { model: 'ceramic_pot', x: X(18) + 22, y: LOW, z: Z(4) + 24, yaw: 0 },
    { model: 'ceramic_pot', x: X(17) + 100, y: HI, z: Z(33) + 100, yaw: 0 },
    { model: 'ceramic_pot', x: X(20) + 24, y: HI, z: Z(23) + 24, yaw: 90 },
  ];
  for (const p of props) b.push(propBrush(p));

  const spawns: SpawnPoint[] = [];
  for (let i = 0; i < 5; i++) spawns.push({ pos: vec3(X(12) + 64 + i * 192, HI, Z(31) + 32), yaw: 0, team: 'T' });
  for (const [x, z] of [[18.5, 5.5], [19.5, 5], [20.5, 5.5], [19, 6.5], [20, 6.5]]) spawns.push({ pos: vec3(X(x), LOW, Z(z)), yaw: 180, team: 'CT' });

  const lane = (x0: number, z0: number, x1: number, z1: number, y = HI, yaw = 180): BotLane => ({ a: vec3(X(x0), y, Z(z0)), b: vec3(X(x1), y, Z(z1)), yaw });
  const botLanes: BotLane[] = [
    lane(25.5, 7.2, 30.5, 7.2, SITE_A), // A site
    lane(30, 13.5, 32.5, 13.5), // long
    lane(18.4, 17, 19.6, 17), // catwalk
    lane(3, 9.6, 7.5, 9.6, LOW), // B site
    lane(11.5, 8.4, 16.5, 8.4, LOW), // CT mid
    lane(15.6, 14.8, 17.4, 14.8, LOW), // mid
  ];
  const zone = (c0: number, r0: number, c1: number, r1: number, y: number): Zone => ({ min: vec3(X(c0), y, Z(r0)), max: vec3(X(c1 + 1), y + 128, Z(r1 + 1)) });
  /** Centre of a cell. The first one is where CTs that watch neither site wait. */
  const spots: [number, number][] = [[15, 8], [30, 6], [25, 7], [31, 10], [30, 17], [31, 21], [30, 25], [26, 21], [22, 24], [22, 13], [19, 17], [16, 14], [16, 22], [16, 28],
    [11, 24], [8, 18], [4, 17], [13, 17], [6, 9], [7, 4], [12, 6], [20, 8], [25, 9]];

  return {
    name: 'de_dust2',
    view: { pos: vec3(-60, 110, 900), yaw: 6, pitch: -4 },
    brushes: b,
    spawns,
    sunDir: vec3(0.46, 0.8, 0.38),
    botLanes,
    hotspots: spots.map(([c, r]) => vec3(X(c) + 64, FLOOR[GRID.rows[r][c]][0], Z(r) + 64)),
    bombsites: { A: zone(25, 4, 30, 7, SITE_A), B: zone(3, 5, 7, 9, LOW) },
    signs: [
      { text: 'A', x: X(24) - 1, y: 210, z: Z(24), yaw: -90, arrow: 'left' }, { text: 'A', x: X(33) - 1, y: 150, z: Z(16), yaw: -90, arrow: 'left' },
      { text: 'A', x: X(24) - 1, y: 150, z: Z(13), yaw: -90, arrow: 'left' }, { text: 'A', x: X(28), y: SITE_A + 130, z: Z(3) + 1, yaw: 0, arrow: 'right' },
      { text: 'B', x: X(2) + 1, y: LOW + 150, z: Z(6), yaw: 90, arrow: 'right' }, { text: 'B', x: X(8) + 1, y: 150, z: Z(24), yaw: 90, arrow: 'right' },
      { text: 'B', x: X(12), y: LOW + 150, z: Z(10) - 1, yaw: 180, arrow: 'right' },
    ],
    props,
  };
}
