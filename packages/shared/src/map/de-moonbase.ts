import { vec3 } from '../math/vec3.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_moonbase: a station on the moon, under a dome, with three even lanes. Mid is wide and open, and holding it opens a side way into each
 * site: the workshop to B, the connector to A. The main ways are the alley to B and the landing yard to A, with a store
 * room between that yard and mid. Ts start south, CTs north.
 */
const ROWS = [
  '&&&&&&&&&&##########==========', // 0
  '&bbbbbbbb&##.......#=aaaaaaaa=', // 1
  '&bbbbbbbb&##.......#=aaaaaaaa=', // 2
  '&bbbbbbbbD...........aaaaaaaa=', // 3
  '&bbbbbbbbD...........aaaaaaaa=', // 4
  '&bbbbbbbb&##..###..#=aaaaaaaa=', // 5
  '&bbbbbbbb&##..###..#=aaaaaaaa=', // 6
  '&bbbbbbbb&##..###..#=aaaaaaaa=', // 7
  '&&&..&&DD&##..###..DDaaaaaaaa=', // 8
  '&&&..&hhh&##.......#=====..===', // 9
  '&&&..&hhhhhD.......#=====..===', // 10
  '&&&..&hhhhhD.......###ssD...==', // 11
  '&&&..&&&&&##.......DssssD...==', // 12
  '&&&...&&&&##.......DssssD...==', // 13
  '&&&...&&&&##.......#ssss=...==', // 14
  '&&&...&&&&##.......#=====...==', // 15
  '&.....&&&&##.......#=====...==', // 16
  '&.....&&&&####...###=====....=', // 17
  '&.....########...###==.......=', // 18
  '&............................=', // 19
  '&............................=', // 20
  '%%%%%%%%%%..........%%%%%%%%%%', // 21
  '%%%%%%%%...............%%%%%%%', // 22
  '%%%%%%%%...............%%%%%%%', // 23
  '%%%%%%%%...............%%%%%%%', // 24
  '%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%', // 25
];

export function buildMoonbase(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'hull', roofTop: 240, crates: 'case',
    floors: { '.': { y: 0, mat: 'regolith' }, a: { y: 0, mat: 'deck' }, b: { y: 0, mat: 'deck' }, h: { y: 0, mat: 'deck', roof: 160 }, s: { y: 0, mat: 'deck', roof: 160 } },
    doors: { D: { y: 0, h: 128, top: 240, mat: 'hull', floor: 'deck' } },
    walls: { '#': { mats: ['panel'], h: 336 }, '&': { mats: ['panel'], h: 288 }, '%': { mats: ['hull'], h: 256 }, '=': { mats: ['panel'], h: 256 } },
  });
  // A: containers around the default spot.
  l.container(23, 2.2, 23.9, 4.2, 'pod'); l.container(25.4, 5.6, 27.6, 6.5, 'tank'); l.crate(25.4, 3.4, 80); l.crate(26.05, 3.4, 64); l.crate(28.5, 1.5, 80); l.crate(22.6, 6.4, 72); l.crate(28.6, 8.4, 72); l.crate(21.5, 1.6, 72); l.crate(23.6, 8.5, 64);
  // B: the stack in the middle, shelves of boxes on the walls.
  l.crate(4.2, 4.2, 88); l.crate(4.9, 4.2, 72); l.crate(4.2, 4.2, 60, 88); l.crate(1.5, 1.5, 80); l.crate(7.4, 1.6, 72); l.crate(1.5, 6.4, 72, 0, 104); l.crate(6.4, 6.4, 72); l.crate(8.5, 5.5, 64); l.container(2.6, 1.05, 4.6, 1.95, 'pod');
  // Mid: a fuel tank and loose cases under the T entrance.
  l.container(14.4, 12.2, 15.3, 14.2, 'tank'); l.crate(12.4, 14.4, 72); l.crate(18.6, 15.5, 80); l.crate(18.6, 10.4, 64); l.crate(12.4, 9.4, 64); l.crate(12.5, 16.5, 64); l.crate(16.6, 9.9, 64);
  l.crate(12.4, 6.4, 60); l.crate(18.6, 6.6, 60);
  // T side.
  l.crate(8.6, 19.4, 72); l.crate(20.4, 20.5, 80); l.crate(20.4, 19.9, 64); l.crate(12.4, 20.5, 72); l.container(9, 23.1, 11, 24, 'pod'); l.crate(22.5, 22.5, 72); l.crate(22.4, 24.4, 72);
  // Alley to B, yard to A.
  l.crate(5.5, 16.5, 72); l.crate(1.5, 19.5, 72); l.crate(3.4, 13.5, 64); l.crate(4.6, 10.4, 56); l.container(25.1, 13, 26, 15, 'pod'); l.crate(28.5, 18, 80); l.crate(22.6, 18.5, 72); l.crate(27.6, 11.5, 64);
  // Workshop, store and the CT side.
  l.crate(6.5, 9.5, 64); l.crate(9.4, 10.35, 56); l.crate(20.5, 14.5, 72); l.crate(23.5, 11.45, 60); l.crate(10.5, 3.35, 56); l.crate(19.5, 4.65, 60); l.crate(12.5, 1.5, 72); l.crate(18.5, 1.5, 72);
  l.prop('Barrel_01', 27.5, 1.3); l.prop('barrel_03', 27, 1.3); l.prop('concrete_road_barrier_02', 15.5, 17.2, 0); l.prop('concrete_road_barrier_02', 14.6, 19.6, 0); l.prop('concrete_road_barrier_02', 26.5, 10.2, 0); l.prop('old_tyre', 25.3, 18.3, 0, 0, true); l.prop('old_tyre', 25.3, 18.3, 0, 8, true);
  l.prop('Barrel_01', 7.3, 7.6); l.prop('barrel_03', 20.3, 12.4); l.prop('cardboard_box_01', 22.5, 14.7); l.prop('cardboard_box_01', 22.9, 14.7); l.prop('metal_jerrycan_green', 8.3, 11.75); l.prop('cement_bag', 1.4, 17.6); l.prop('old_military_crate', 17.6, 1.4, 0);
  l.prop('Barrel_01', 18.7, 11.3);
  const warm: Lamp['color'] = [1, 0.66, 0.34], cool: Lamp['color'] = [0.6, 0.86, 1];
  const lamp = (c: number, r: number, y: number, kind: Lamp['kind'], color: Lamp['color'], yaw = 0): Lamp => ({ pos: vec3(l.X(c), y, l.Z(r)), kind, color, yaw });
  return l.finish({
    name: 'de_moonbase', theme: 'moon', sunDir: vec3(-0.62, 0.56, 0.42), view: { pos: vec3(l.X(15.8), 150, l.Z(16.6)), yaw: 10, pitch: -8 },
    T: [[12.5, 22.8], [14, 22.8], [15.5, 22.8], [17, 22.8], [18.5, 22.8]], CT: [[13.5, 1.9], [15.5, 1.7], [17.3, 2.2], [14.5, 2.9], [16.5, 2.9]],
    A: [24, 2.4, 28, 5.6], B: [2.4, 2.4, 7, 6],
    spots: [[15.5, 4], [24.8, 4.8], [27.5, 4.4], [22.4, 4], [27, 7.6], [24.6, 7.4], [26, 9.6], [27, 14], [26.5, 17], [24, 19.8], [21.5, 13], [17, 12], [13.5, 11.6], [17, 15.6], [15.4, 18.4], [13.2, 7.6], [18, 8.4], [8.5, 9.6], [7.6, 10.8], [7.4, 4], [3, 6.8], [3.4, 2.6], [4, 11.8], [4.4, 14.8], [2.6, 18]],
    lanes: [[24.6, 4.9, 27.8, 4.9], [2.4, 5.8, 5.6, 5.8], [12.8, 11.6, 17.8, 11.6], [13, 3.9, 18, 3.9], [27, 13, 27, 17]],
    signs: [
      { text: 'B', c: 9, r: 19, y: 170, yaw: 0, arrow: 'left' }, { text: 'A', c: 29, r: 19.5, y: 170, yaw: -90, arrow: 'left' }, { text: 'B', c: 12, r: 12.6, y: 190, yaw: 90, arrow: 'right' }, { text: 'A', c: 19, r: 14.6, y: 190, yaw: -90, arrow: 'left' },
      { text: 'A', c: 19, r: 1.9, y: 190, yaw: -90, arrow: 'left' }, { text: 'B', c: 12, r: 1.9, y: 190, yaw: 90, arrow: 'right' },
    ],
    lamps: [
      lamp(7.5, 10.4, 157, 'tube', cool), lamp(9.8, 11.4, 157, 'tube', cool), lamp(21.4, 13.4, 157, 'tube', cool), lamp(22.8, 12.4, 157, 'tube', cool),
      lamp(19, 13, 166, 'wall', warm, -90), lamp(12, 11, 166, 'wall', warm, 90), lamp(25, 12.9, 166, 'wall', warm, 90), lamp(9, 4, 166, 'wall', warm, -90), lamp(10, 4, 166, 'wall', warm, 90),
    ],
  });
}
