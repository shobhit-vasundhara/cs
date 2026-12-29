import { vec3 } from '../math/vec3.ts';
import { type Brush, boxBrush, cylinderBrush } from '../physics/brush.ts';
import { type GridSpec, cellX, cellZ, mergeCells, rectBrush, validateGrid } from './grid-builder.ts';
import { type PropPlacement, propBrush } from './props.ts';
import type { BotLane, Lamp, MapDef, Pipe, SpawnPoint, Truss } from './types.ts';

/**
 * de_foundry: a closed-down steelworks for close fights, a quarter of de_dust2's area. Everything turns around the
 * casting hall: a door on each side, a furnace that blocks the view across, and a walkway above that leads straight
 * over bomb site A in the container yard. Site B is the boiler room. Ts start south, CTs north.
 * One cell = 128 units. North (-Z) is up.
 *
 * Legend:
 *   # brick   & painted brick   % concrete   = steel cladding
 *   c yard, CT spawn   t yard, T spawn   y container yard, A   e alley        (open sky)
 *   h casting hall     b boiler room, B  s store rooms                        (roofed)
 *   D doorway          U upper doorway from the walkway to the balcony over A
 */
const GRID: GridSpec = {
  cell: 128,
  originX: -1152,
  originZ: -1088,
  rows: [
    '######%%%%%%%=====', // 0
    '&&&&&#ccccccDyyyy=', // 1
    '&&&&&#cccccc#yyyy=', // 2
    '&bbbbDcccccc#yyyy=', // 3
    '&bbbb####DD##yyyy=', // 4
    '&bbbb#hhhhhhUyyyy=', // 5
    '&bbbb#hhhhhh#yyyy=', // 6
    '&bbbb#hhhhhhDyyyy=', // 7
    '&bbbbDhhhhhh#yyyy=', // 8
    '&&DD##hhhhhh#%DD%%', // 9
    '%ssss#hhhhhh#%eee%', // 10
    '%ssss##DD###%%%ee%', // 11
    '%sss##tttttt##eee%', // 12
    '%sssDtttttttDeeee%', // 13
    '%sss#ttttttt#%%%%%', // 14
    '%%%%%ttttttt#%%%%%', // 15
    '%%%%%############%', // 16
  ],
};

const BOTTOM = -128;
const WALLS: Record<string, [string, number]> = { '#': ['brick', 416], '&': ['whitebrick', 304], '%': ['cwall', 256], '=': ['cladding', 224] };
const FLOOR: Record<string, string> = { c: 'asphalt', t: 'asphalt', y: 'asphalt', e: 'asphalt', h: 'cfloor', b: 'cfloor', s: 'cfloor', D: 'cfloor' };
/** Underside of the roof over each room. */
const HALL_ROOF = 352, B_ROOF = 256, STORE_ROOF = 144;
const DOOR_H = 124;
/** Walkway: 8 steps of 17 units lead up to it. */
const DECK = 136, STEP = 17;

const X = (c: number) => cellX(GRID, c);
const Z = (r: number) => cellZ(GRID, r);

export function buildFoundry(): MapDef {
  validateGrid(GRID);
  const b: Brush[] = [], rows = GRID.rows;
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string) => b.push(boxBrush(x0, y0, z0, x1, y1, z1, mat));

  // --- Floors and walls.
  for (const [mat, rects] of mergeCells(GRID, (c) => FLOOR[c] ?? null)) for (const rc of rects) b.push(rectBrush(GRID, rc, BOTTOM, 0, mat));
  for (const [ch, rects] of mergeCells(GRID, (c) => (WALLS[c] ? c : null))) for (const rc of rects) b.push(rectBrush(GRID, rc, BOTTOM, WALLS[ch][1], WALLS[ch][0]));
  // Lintels, in the wall's own material, over steel frames.
  for (const rc of mergeCells(GRID, (c) => (c === 'D' ? c : null)).get('D')!) {
    const alongX = WALLS[rows[rc.r0][rc.c0 - 1]] && WALLS[rows[rc.r1][rc.c1 + 1]];
    const [mat, h] = WALLS[alongX ? rows[rc.r0][rc.c0 - 1] : rows[rc.r0 - 1][rc.c0]];
    b.push(rectBrush(GRID, rc, DOOR_H, h, mat));
    const x0 = X(rc.c0), x1 = X(rc.c1 + 1), z0 = Z(rc.r0), z1 = Z(rc.r1 + 1), w = 5;
    if (alongX) for (const z of [z0 - 2, z1 - 4]) { box(x0, 0, z, x0 + w, DOOR_H, z + 6, 'steel'); box(x1 - w, 0, z, x1, DOOR_H, z + 6, 'steel'); box(x0, DOOR_H - w, z, x1, DOOR_H, z + 6, 'steel'); }
    else for (const x of [x0 - 2, x1 - 4]) { box(x, 0, z0, x + 6, DOOR_H, z0 + w, 'steel'); box(x, 0, z1 - w, x + 6, DOOR_H, z1, 'steel'); box(x, DOOR_H - w, z0, x + 6, DOOR_H, z1, 'steel'); }
  }
  // Upper doorway.
  box(X(12), BOTTOM, Z(5), X(13), DECK - 8, Z(6), 'brick');
  box(X(12), DECK + DOOR_H, Z(5), X(13), 416, Z(6), 'brick');

  // --- Roofs. The daylight comes in through strips where the glass is gone; only the bars are left.
  const roof = (x0: number, z0: number, x1: number, z1: number, y: number, inset: number, gaps: [number, number][]) => {
    let z = z0;
    for (const [g0, g1] of gaps) {
      box(x0, y, z, x1, y + 16, z0 + g0, 'roofing');
      box(x0, y, z0 + g0, x0 + inset, y + 16, z0 + g1, 'roofing');
      box(x1 - inset, y, z0 + g0, x1, y + 16, z0 + g1, 'roofing');
      for (let x = x0 + inset + 64; x < x1 - inset - 8; x += 64) box(x - 2, y + 6, z0 + g0, x + 2, y + 12, z0 + g1, 'steel');
      box(x0 + inset, y + 6, z0 + (g0 + g1) / 2 - 2, x1 - inset, y + 12, z0 + (g0 + g1) / 2 + 2, 'steel');
      z = z0 + g1;
    }
    box(x0, y, z, x1, y + 16, z1, 'roofing');
  };
  roof(X(6), Z(5), X(12), Z(11), HALL_ROOF, 64, [[128, 288], [448, 608]]);
  roof(X(1), Z(3), X(5), Z(9), B_ROOF, 96, [[208, 336], [480, 608]]);
  for (const rc of mergeCells(GRID, (c) => (c === 's' ? c : null)).get('s')!) b.push(rectBrush(GRID, rc, STORE_ROOF, STORE_ROOF + 16, 'cwall'));

  // --- Walkway in the hall, balcony over A, and the two stairs.
  const deck = (x0: number, z0: number, x1: number, z1: number) => { box(x0, DECK - 4, z0, x1, DECK, z1, 'plate'); };
  const beam = (x0: number, z0: number, x1: number, z1: number) => box(x0, DECK - 14, z0, x1, DECK - 4, z1, 'steel');
  deck(X(6), Z(5), X(14), Z(6)); deck(X(11), Z(6), X(12), Z(7));
  beam(X(7), Z(6) - 6, X(11), Z(6)); beam(X(11), Z(7) - 6, X(12), Z(7)); beam(X(11), Z(6), X(11) + 6, Z(7) - 6);
  beam(X(13), Z(6) - 6, X(14), Z(6)); beam(X(14) - 6, Z(5), X(14), Z(6) - 6);
  const stairs = (x0: number, x1: number, low: number, high: number) => {
    const run = (high - low) / 8;
    for (let i = 0; i < 8; i++) {
      box(x0, 0, low + i * run, x1, (i + 1) * STEP - 3, low + (i + 1) * run, 'cwall');
      box(x0, (i + 1) * STEP - 3, low + i * run, x1, (i + 1) * STEP, low + (i + 1) * run, 'plate');
    }
  };
  stairs(X(6), X(7), Z(8), Z(6));
  stairs(X(13), X(14), Z(3), Z(5));
  /** Railing between two points on the deck. */
  const rail = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 64)), ax = x1 > x0 ? 1.5 : 0, az = z1 > z0 ? 1.5 : 0;
    for (const y of [18, 37]) box(x0 - 1.5 + ax, DECK + y, z0 - 1.5 + az, x1 + 1.5 - ax, DECK + y + 3, z1 + 1.5 - az, 'yellow');
    for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n; box(x - 2, DECK, z - 2, x + 2, DECK + 41, z + 2, 'yellow'); }
  };
  rail(X(7), Z(6) - 3, 32, Z(6) - 3); rail(128, Z(6) - 3, X(11) + 3, Z(6) - 3); // the gap is a way down
  rail(X(11) + 3, Z(6) - 3, X(11) + 3, Z(7) - 3); rail(X(11) + 3, Z(7) - 3, X(12) - 3, Z(7) - 3);
  rail(X(14) - 3, Z(5), X(14) - 3, Z(6) - 3); rail(X(13) + 3, Z(6) - 3, X(14) - 3, Z(6) - 3);

  // --- Casting hall: furnace, columns, machines, crates.
  const post = (x: number, z: number, h: number, s = 7) => { box(x - s, 0, z - s, x + s, h, z + s, 'steel'); box(x - s - 4, 0, z - s - 4, x + s + 4, 5, z + s + 4, 'steel'); };
  for (const x of [-128, X(11)]) post(x, Z(6) - 8, DECK - 14, 5);
  post(X(11) + 6, Z(7) - 6, DECK - 14, 5); post(X(14) - 6, Z(6) - 6, DECK - 14, 5);
  for (const [x, z] of [[-192, 176], [192, 176], [-192, -176], [192, -176]]) post(x, z, HALL_ROOF);
  box(-100, 0, -120, 100, 14, 80, 'cwall');
  b.push(cylinderBrush(0, -20, 78, 14, 34, 'steel'), cylinderBrush(0, -20, 70, 34, 176, 'rust'), cylinderBrush(0, -20, 76, 96, 106, 'steel'), cylinderBrush(0, -20, 70, 176, 226, 'rust', 16, 30), cylinderBrush(0, -20, 26, 226, HALL_ROOF, 'rust', 12));
  const crate = (x: number, z: number, s: number, y = 0, h = s) => box(x - s / 2, y, z - s / 2, x + s / 2, y + h, z + s / 2, 'crate');
  /** Machine: a painted steel body on a plinth. */
  const machine = (x0: number, z0: number, x1: number, z1: number, h: number, mat = 'green') => { box(x0 + 3, 0, z0 + 3, x1 - 3, 8, z1 - 3, 'steel'); box(x0, 8, z0, x1, h, z1, mat); box(x0 - 2, h, z0 - 2, x1 + 2, h + 4, z1 + 2, 'steel'); };
  machine(110, 190, 230, 246, 44); machine(-376, 150, -320, 290, 76);
  crate(346, 282, 72); crate(346, 282, 56, 72); crate(346, 208, 60); crate(-52, 236, 64); crate(44, -286, 60); crate(-168, -404, 72); crate(236, -20, 64); crate(-190, 60, 56);

  // --- Boiler room, B.
  for (const z of [-572, -404]) b.push(cylinderBrush(-944, z, 74, 0, 12, 'cwall'), cylinderBrush(-944, z, 68, 12, 168, 'rust'), cylinderBrush(-944, z, 73, 84, 94, 'steel'), cylinderBrush(-944, z, 68, 168, 196, 'rust', 16, 36), cylinderBrush(-944, z, 14, 196, B_ROOF, 'steel', 8));
  machine(-588, -452, -514, -268, 104); box(-572, 108, -400, -530, B_ROOF, -358, 'rust');
  machine(-1020, -120, -960, 40, 92, 'steel');
  crate(-756, -262, 72); crate(-756, -262, 52, 72); crate(-690, -268, 56); crate(-644, -536, 72); crate(-556, -110, 72); crate(-850, -650, 64); crate(-976, -228, 64);

  // --- Store rooms: a partition makes the corner.
  box(X(1), 0, Z(12), -820, STORE_ROOF, Z(12) + 10, 'whitebrick');
  crate(-556, 236, 72); crate(-556, 410, 64); crate(-980, 236, 64); crate(-980, 800, 72); crate(-680, 500, 56); crate(-900, 640, 60);
  /** Steel shelves against a wall. */
  const shelf = (x0: number, z0: number, x1: number, z1: number) => { for (const y of [10, 46, 82]) box(x0, y, z0, x1, y + 4, z1, 'steel'); for (const x of [x0, x1 - 4]) for (const z of [z0, z1 - 4]) box(x, 0, z, x + 4, 118, z + 4, 'steel'); };
  shelf(-860, 196, -732, 224); shelf(-1020, 330, -992, 440);

  // --- Container yard, A.
  /** Shipping container: `open` ones can be run through from end to end. */
  const container = (x0: number, z0: number, x1: number, z1: number, mat: string, open = false, y = 0) => {
    const H = 118, long = x1 - x0 > z1 - z0;
    if (!open) box(x0 + 1.5, y + 4, z0 + 1.5, x1 - 1.5, y + H - 4, z1 - 1.5, mat);
    else {
      box(x0 + 5, y, z0 + 5, x1 - 5, y + 5, z1 - 5, 'crate'); box(x0, y + H - 6, z0, x1, y + H - 4, z1, mat);
      if (long) { box(x0, y + 5, z0 + 1, x1, y + H - 6, z0 + 5, mat); box(x0, y + 5, z1 - 5, x1, y + H - 6, z1 - 1, mat); } else { box(x0 + 1, y + 5, z0, x0 + 5, y + H - 6, z1, mat); box(x1 - 5, y + 5, z0, x1 - 1, y + H - 6, z1, mat); }
    }
    // Frame: corner posts and edge beams.
    for (const x of [x0, x1 - 6]) for (const z of [z0, z1 - 6]) box(x, y, z, x + 6, y + H, z + 6, `${mat}frame`);
    for (const yy of [0, H - 5]) {
      for (const z of [z0, z1 - 5]) box(x0 + 6, y + yy, z, x1 - 6, y + yy + 5, z + 5, `${mat}frame`);
      for (const x of [x0, x1 - 5]) box(x, y + yy, z0 + 6, x + 5, y + yy + 5, z1 - 6, `${mat}frame`);
    }
  };
  container(908, -600, 1020, -328, 'blue');
  container(676, -816, 948, -704, 'red');
  container(690, -262, 962, -134, 'green', true);
  crate(872, -560, 72); crate(690, -590, 64); crate(692, -526, 56); crate(980, -650, 64); crate(550, -50, 72); crate(550, 20, 60); crate(980, 16, 72); crate(980, -920, 72); crate(556, -280, 56);

  // --- Alley, and the two spawn yards.
  machine(960, 210, 1020, 310, 52); crate(676, 226, 64); crate(806, 420, 64); crate(980, 660, 72); crate(676, 484, 72); crate(676, 484, 52, 72);
  container(236, 676, 348, 948, 'blue'); crate(-470, 910, 72); crate(-470, 838, 60); crate(-340, 490, 64); crate(60, 560, 72); crate(330, 490, 72); crate(-476, 610, 56);
  crate(-340, -910, 72); crate(-150, -620, 72); crate(-86, -616, 56); crate(340, -620, 72); crate(300, -880, 60); crate(-330, -760, 60);

  // --- Detail props (CC0 models).
  const props: PropPlacement[] = [
    { model: 'Barrel_01', x: 360, y: 0, z: 150, yaw: 0 }, { model: 'barrel_03', x: 358, y: 0, z: 112, yaw: 90 }, { model: 'barrel_03', x: -230, y: 0, z: -420, yaw: 0 },
    { model: 'Barrel_01', x: -540, y: 0, z: -230, yaw: 0 }, { model: 'barrel_03', x: -540, y: 0, z: -192, yaw: 0 }, { model: 'Barrel_01', x: -996, y: 0, z: -676, yaw: 0 },
    { model: 'barrel_03', x: 990, y: 0, z: -290, yaw: 0 }, { model: 'Barrel_01', x: 990, y: 0, z: -90, yaw: 0 }, { model: 'Barrel_01', x: 950, y: 0, z: -80, yaw: 90 },
    { model: 'concrete_road_barrier_02', x: 600, y: 0, z: -770, yaw: 0 }, { model: 'concrete_road_barrier_02', x: 850, y: 0, z: 560, yaw: 90 }, { model: 'concrete_road_barrier_02', x: 60, y: 0, z: -720, yaw: 0 },
    { model: 'concrete_road_barrier_02', x: -160, y: 0, z: 660, yaw: 0 }, { model: 'concrete_road_barrier_02', x: 160, y: 0, z: 660, yaw: 0 },
    { model: 'old_tyre', x: 1000, y: 0, z: 470, yaw: 0, lying: true }, { model: 'old_tyre', x: 1000, y: 8, z: 470, yaw: 0, lying: true }, { model: 'old_tyre', x: 1002, y: 16, z: 472, yaw: 0, lying: true },
    { model: 'metal_jerrycan_green', x: 1008, y: 0, z: 510, yaw: 90 }, { model: 'metal_jerrycan_green', x: -366, y: 80, z: 190, yaw: 90 },
    { model: 'cardboard_box_01', x: -840, y: 50, z: 211, yaw: 90 }, { model: 'cardboard_box_01', x: -800, y: 50, z: 211, yaw: 90 }, { model: 'cardboard_box_01', x: -760, y: 86, z: 211, yaw: 90 }, { model: 'cardboard_box_01', x: -1006, y: 50, z: 380, yaw: 0 },
    { model: 'cement_bag', x: -990, y: 0, z: 620, yaw: 0 }, { model: 'cement_bag', x: -990, y: 9, z: 622, yaw: 0 }, { model: 'cement_bag', x: -960, y: 0, z: 624, yaw: 0 },
    { model: 'wooden_crate_02', x: 160, y: 48, z: 218, yaw: 90 }, { model: 'old_military_crate', x: -550, y: 0, z: 304, yaw: 90 },
    { model: 'Barrel_01', x: 362, y: 0, z: 930, yaw: 0 }, { model: 'barrel_03', x: -360, y: 0, z: -600, yaw: 0 },
  ];
  for (const p of props) b.push(propBrush(p));

  // --- Lamps, trusses and pipes: looks and baked light only.
  const warm: Lamp['color'] = [1, 0.74, 0.42], cool: Lamp['color'] = [0.78, 0.92, 1];
  const lamps: Lamp[] = [
    ...[[-256, 250], [256, 60], [-100, -250], [130, 262]].map(([x, z]): Lamp => ({ pos: vec3(x, 262, z), color: warm, kind: 'pendant' })),
    ...[[-790, -100], [-700, -480], [-790, -640]].map(([x, z]): Lamp => ({ pos: vec3(x, 206, z), color: warm, kind: 'pendant' })),
    ...[[-880, 300], [-650, 300], [-830, 560], [-830, 740]].map(([x, z]): Lamp => ({ pos: vec3(x, STORE_ROOF - 3, z), color: cool, kind: 'tube', yaw: 0 })),
    { pos: vec3(X(10), DECK - 18, Z(5) + 60), color: cool, kind: 'tube', yaw: 0 }, { pos: vec3(-250, DECK - 18, Z(5) + 60), color: cool, kind: 'tube', yaw: 0 },
    { pos: vec3(-128, 158, Z(12) + 1), color: warm, kind: 'wall', yaw: 0 }, { pos: vec3(128, 158, Z(4) - 1), color: warm, kind: 'wall', yaw: 180 }, { pos: vec3(768, 158, Z(9) - 1), color: warm, kind: 'wall', yaw: 180 },
    { pos: vec3(768, 158, Z(10) + 1), color: warm, kind: 'wall', yaw: 0 }, { pos: vec3(X(13) + 1, 158, -128), color: warm, kind: 'wall', yaw: 90 }, { pos: vec3(X(12) - 1, 158, 640), color: warm, kind: 'wall', yaw: -90 },
  ];
  const trusses: Truss[] = [
    ...[0.55, 2.9, 4.95].map((r): Truss => ({ a: vec3(X(6), HALL_ROOF, Z(5 + r)), b: vec3(X(12), HALL_ROOF, Z(5 + r)), h: 44 })),
    ...[1.2, 3.2, 5.2].map((r): Truss => ({ a: vec3(X(1), B_ROOF, Z(3 + r)), b: vec3(X(5), B_ROOF, Z(3 + r)), h: 26 })),
  ];
  const pipes: Pipe[] = [
    { points: [vec3(-376, 290, Z(5)), vec3(-376, 290, Z(11))], r: 7, material: 'rust' }, { points: [vec3(-374, 270, Z(5)), vec3(-374, 270, Z(11))], r: 4, material: 'steel' },
    { points: [vec3(376, 300, Z(5)), vec3(376, 300, Z(11))], r: 6, material: 'steel' },
    { points: [vec3(-944, 226, -404), vec3(-944, 226, -100), vec3(X(5) - 8, 226, -100)], r: 8, material: 'rust' }, { points: [vec3(-944, 226, -572), vec3(-552, 226, -572), vec3(-552, 226, -400)], r: 8, material: 'rust' },
    { points: [vec3(X(1) + 7, 132, Z(12) + 12), vec3(X(1) + 7, 132, Z(15))], r: 5, material: 'rust' }, { points: [vec3(X(1), 134, Z(10) + 7), vec3(X(2), 134, Z(10) + 7)], r: 5, material: 'rust' },
  ];

  const spawns: SpawnPoint[] = [];
  for (const [x, z] of [[-60, 760], [-180, 760], [60, 760], [-300, 740], [160, 750]]) spawns.push({ pos: vec3(x, 0, z), yaw: 0, team: 'T' });
  for (const [x, z] of [[0, -880], [-120, -880], [120, -880], [-230, -830], [220, -820]]) spawns.push({ pos: vec3(x, 0, z), yaw: 180, team: 'CT' });

  const lane = (x0: number, z0: number, x1: number, z1: number, y = 0, yaw = 180): BotLane => ({ a: vec3(x0, y, z0), b: vec3(x1, y, z1), yaw });
  return {
    name: 'de_foundry',
    theme: 'industrial',
    brushes: b,
    spawns,
    sunDir: vec3(-0.5, 0.78, 0.36),
    view: { pos: vec3(-300, 178, 270), yaw: -38, pitch: -6 },
    botLanes: [lane(720, -430, 830, -430), lane(-860, -170, -690, -170), lane(-250, 280, -130, 280), lane(-200, -384, 200, -384, DECK), lane(-200, -800, 200, -800)],
    // The first one is where CTs that watch neither site wait.
    hotspots: [vec3(150, 0, -380), vec3(600, DECK, -384), vec3(-60, DECK, -384), vec3(320, DECK, -250), vec3(300, 0, -128), vec3(-280, 0, 0), vec3(-120, 0, 260), vec3(130, 0, 120),
      vec3(780, 0, -420), vec3(600, 0, -128), vec3(760, 0, -20), vec3(800, 0, -890), vec3(825, 5, -198), vec3(760, 0, 256), vec3(900, 0, 380), vec3(740, 0, 620),
      vec3(-700, 0, -170), vec3(-820, 0, -420), vec3(-600, 0, -640), vec3(-770, 0, 128), vec3(-700, 0, 300), vec3(-720, 0, 640), vec3(-60, 0, 760), vec3(80, 0, -800)],
    bombsites: { A: { min: vec3(640, 0, -590), max: vec3(904, 128, -264) }, B: { min: vec3(-870, 0, -500), max: vec3(-600, 128, -150) } },
    signs: [
      { text: 'A', x: X(12) - 1, y: 190, z: -40, yaw: -90, arrow: 'left' }, { text: 'A', x: X(17) - 1, y: 150, z: -230, yaw: -90, arrow: 'left' }, { text: 'A', x: X(12) - 1, y: 210, z: 540, yaw: -90, arrow: 'right' },
      { text: 'A', x: 320, y: 190, z: Z(1) + 1, yaw: 0, arrow: 'right' }, { text: 'A', x: 580, y: 190, z: Z(9) - 1, yaw: 180, arrow: 'left' },
      { text: 'B', x: X(6) + 1, y: 190, z: 110, yaw: 90, arrow: 'right' }, { text: 'B', x: X(5) + 1, y: 190, z: 760, yaw: 90, arrow: 'right' }, { text: 'B', x: X(6) + 1, y: 190, z: -780, yaw: 90, arrow: 'left' },
      { text: 'B', x: -760, y: 190, z: Z(3) + 1, yaw: 0, arrow: 'left' },
    ],
    props, lamps, trusses, pipes,
  };
}
