import { vec3 } from '../math/vec3.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_polar: a goods station far in the north, two yards side by side, full of snowed-in wagons. Sight lines run between the trains and end at the next
 * one; changing sites takes a few seconds through the doors in the wall between them. The outer yard holds A, the
 * inner one B. Ts start south, CTs north.
 */
const ROWS = [
  '==============================', // 0
  '==.....................=======', // 1
  '==.....................=======', // 2
  '==.....................=======', // 3
  '=##..#####...######...#####===', // 4
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 5
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 6
  '=bbbbbbbbbbbbDaaaaaaaaaaaaaaa=', // 7
  '=bbbbbbbbbbbbDaaaaaaaaaaaaaaa=', // 8
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 9
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 10
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 11
  '=bbbbbbbbbbbbDaaaaaaaaaaaaaaa=', // 12
  '=bbbbbbbbbbbbDaaaaaaaaaaaaaaa=', // 13
  '=bbbbbbbbbbbb#aaaaaaaaaaaaaaa=', // 14
  '=####DD##hhh#####DD#####...===', // 15
  '=##hhhh##hhh####ssss####...===', // 16
  '=##hhhh##hhh####ssss####...===', // 17
  '=##hhhhhhhhhhhhhssssssss...===', // 18
  '=####hh#####ssss####.......===', // 19
  '=###........................==', // 20
  '=###........................==', // 21
  '=###........................==', // 22
  '=######..................=====', // 23
  '=######..................=====', // 24
  '=######..................=====', // 25
  '==============================', // 26
];

export function buildPolar(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'cwall', roofTop: 256,
    floors: { '.': { y: 0, mat: 'iceroad' }, a: { y: 0, mat: 'snow' }, b: { y: 0, mat: 'snow' }, h: { y: 0, mat: 'cfloor', roof: 160 }, s: { y: 0, mat: 'cfloor', roof: 160 } },
    doors: { D: { y: 0, h: 128, top: 256, mat: 'cwall', floor: 'cfloor' } },
    walls: { '#': { mats: ['frostbrick'], h: 320 }, '=': { mats: ['frostclad'], h: 256 } },
  });
  const wagon = (c: number, r0: number, r1: number, mat: string) => l.container(c - 0.45, r0, c + 0.45, r1, mat, true);
  // Outer yard, A.
  for (const c of [16, 19, 22.4, 25.8]) l.track(c, 5, c, 15);
  wagon(16, 8.8, 12, 'red'); wagon(19, 5.6, 8.8, 'blue'); wagon(19, 10.4, 13.2, 'green'); wagon(22.4, 7.6, 11, 'red'); wagon(25.8, 5.6, 8.6, 'green'); wagon(25.8, 10.6, 13.8, 'blue');
  l.crate(23.7, 9.4, 72); l.crate(14.5, 5.5, 72); l.crate(28.5, 9.6, 80); l.crate(20.6, 14.5, 72); l.crate(23.4, 5.5, 72); l.crate(14.5, 10.4, 64); l.crate(20.7, 9.6, 64); l.crate(28.5, 14.4, 72); l.crate(17.5, 6.6, 60);
  // Inner yard, B.
  for (const c of [3, 6, 9.4]) l.track(c, 5, c, 15);
  wagon(3, 6.4, 9.6, 'blue'); wagon(3, 11, 13.8, 'red'); wagon(6, 8.6, 12, 'green'); wagon(9.4, 5.6, 8.4, 'red'); wagon(9.4, 10.6, 13.4, 'blue');
  l.crate(7.5, 10.2, 72); l.crate(7.5, 10.75, 56); l.crate(1.5, 5.5, 72); l.crate(12.4, 5.5, 72); l.crate(12.4, 10.4, 72); l.crate(1.5, 10.3, 64); l.crate(7.4, 14.5, 64); l.crate(7.5, 5.6, 64);
  // Halls between the T side and the yards.
  l.crate(3.5, 16.5, 72); l.crate(9.5, 16.4, 60); l.crate(13.5, 18.4, 56); l.crate(19.5, 16.5, 72); l.crate(21.5, 18.35, 56); l.crate(24.5, 17, 72); l.crate(26.5, 15.5, 64);
  // T side: a train that was never unloaded, and the CT side.
  l.container(10.4, 20.9, 13.4, 21.8, 'green', true); l.container(17.5, 20.9, 20.5, 21.8, 'red', true); l.crate(4.5, 20.5, 72); l.crate(27.5, 22.4, 80); l.crate(23.5, 22.5, 72); l.crate(7.5, 25.4, 72); l.crate(24.4, 25.4, 72); l.crate(15.4, 20.6, 64);
  l.crate(2.6, 1.6, 72); l.crate(22.4, 1.6, 72); l.crate(7.5, 3.4, 72); l.crate(15.5, 3.4, 80); l.crate(16.15, 3.4, 60); l.crate(10.4, 3.9, 56);
  l.prop('Barrel_01', 14.3, 14.6); l.prop('barrel_03', 14.75, 14.7); l.prop('concrete_road_barrier_02', 20.4, 6.2); l.prop('concrete_road_barrier_02', 25.4, 19.4); l.prop('concrete_road_barrier_02', 11, 14.4); l.prop('old_tyre', 27.6, 5.4, 0, 0, true); l.prop('old_tyre', 27.6, 5.4, 0, 8, true);
  l.prop('Barrel_01', 11.6, 17.6); l.prop('cardboard_box_01', 16.3, 17.5); l.prop('cement_bag', 1.4, 14.4); l.prop('metal_jerrycan_green', 28.6, 11.2); l.prop('Barrel_01', 22.5, 3.6); l.prop('barrel_03', 2.4, 3.5); l.prop('old_military_crate', 12.4, 1.4);
  const warm: Lamp['color'] = [1, 0.62, 0.28], cool: Lamp['color'] = [0.78, 0.92, 1];
  const lamp = (c: number, r: number, y: number, kind: Lamp['kind'], color: Lamp['color'], yaw = 0): Lamp => ({ pos: vec3(l.X(c), y, l.Z(r)), kind, color, yaw });
  return l.finish({
    name: 'de_polar', theme: 'polar', sunDir: vec3(0.5, 0.62, 0.42), view: { pos: vec3(l.X(17.4), 170, l.Z(14.4)), yaw: -18, pitch: -8 },
    T: [[12, 24], [14, 24], [16, 24], [18, 24], [20, 24]], CT: [[9.5, 1.9], [11.5, 2.3], [13.5, 1.9], [15.5, 1.9], [17.5, 1.9]],
    A: [20.4, 7.4, 24.8, 11.4], B: [4.4, 8.4, 8.6, 12.4],
    spots: [[12, 3.6], [21.2, 8.2], [24, 7.6], [21, 11.8], [27.4, 8], [27.4, 12.4], [17.4, 9.6], [17.4, 13.6], [15, 7.6], [20.4, 4.6], [25.4, 16.4], [18, 17.4], [22.8, 18.4], [14.2, 12.6], [7.6, 8.4], [4.6, 7], [4.6, 12.6], [7.8, 13], [11.2, 7.6], [11.2, 12.4], [4, 4.5], [5.5, 17.5], [10.4, 17.6], [14, 19.4], [6, 21.6], [22, 20.6]],
    lanes: [[21, 11.7, 24.6, 11.7], [4.6, 13.2, 8, 13.2], [17.4, 7.6, 17.4, 12.6], [9, 2.8, 14, 2.8], [21, 20.5, 27, 20.5]],
    signs: [
      { text: 'B', c: 8.5, r: 20, y: 180, yaw: 0, arrow: 'left' }, { text: 'A', c: 18, r: 20, y: 180, yaw: 0, arrow: 'right' }, { text: 'A', c: 13, r: 10.5, y: 190, yaw: -90, arrow: 'left' }, { text: 'B', c: 14, r: 10.5, y: 190, yaw: 90, arrow: 'right' },
      { text: 'B', c: 7.5, r: 4, y: 190, yaw: 180, arrow: 'right' }, { text: 'A', c: 16, r: 4, y: 190, yaw: 180, arrow: 'left' },
    ],
    lamps: [
      lamp(5, 16.6, 157, 'tube', cool), lamp(8, 18.5, 157, 'tube', cool), lamp(10.5, 16.4, 157, 'tube', cool), lamp(13, 18.5, 157, 'tube', cool), lamp(18, 16.6, 157, 'tube', cool), lamp(21, 18.6, 157, 'tube', cool), lamp(14, 19.5, 157, 'tube', cool),
      lamp(6, 15, 166, 'wall', warm, 180), lamp(18, 15, 166, 'wall', warm, 180), lamp(14, 8, 166, 'wall', warm, 90), lamp(13, 13, 166, 'wall', warm, -90), lamp(14, 13, 166, 'wall', warm, 90), lamp(13, 8, 166, 'wall', warm, -90), lamp(14, 20, 172, 'wall', warm, 0),
    ],
  });
}
