import { vec3 } from '../math/vec3.ts';
import { Layout } from './layout.ts';
import type { Lamp, MapDef } from './types.ts';

/**
 * de_neon: the night market of a huge city, in the rain, in the manner of the classic three-lane maps with a strong middle. Mid lies in a hollow and
 * leads to both sites: by the short passage to B and by the connector to A. A is also reached by the long ramp and by
 * the palace, whose balcony is a way down only. B is reached through the apartments. Ts start south, CTs north.
 */
const ROWS = [
  '##############################', // 0
  '###########.......############', // 1
  '#bbbbbbb###.......###aaaaaaa##', // 2
  '#bbbbbbb###.......###aaaaaaa##', // 3
  '#bbbbbbb.............aaaaaaa##', // 4
  '#bbbbbbb.............aaaaaaa##', // 5
  '#bbbbbbb###..##..####aaaaaaa##', // 6
  '#bbbbbbbsss..##..ssssaaaaaaa##', // 7
  '#bbbbbbbsss..##..ssssaaaaaaa##', // 8
  '###hh######..##..####PP###..##', // 9
  '###hh######..##..####PP###..##', // 10
  '###hh######........##ii###..##', // 11
  '###...#####11111111##ii###..##', // 12
  '###...#####mmmmmmmm##ii###..##', // 13
  '#hhh...h###mmmmmmmm##ii###..##', // 14
  '#hhh...hh22mmmmmmmm##ii###..##', // 15
  '#hhh...hh22mmmmmmmm##ii###..##', // 16
  '#hhh#######mmmmmmmm##ii33...##', // 17
  '#hhh#######mmmmmmmm##ii33...##', // 18
  '#hhh#######44444444#####....##', // 19
  '#hhh###.............####....##', // 20
  '#hhh###.............####....##', // 21
  '#hhhhhh.....................##', // 22
  '#hhhhhh.....................##', // 23
  '##########..........##########', // 24
  '########..............########', // 25
  '########..............########', // 26
  '########..............########', // 27
  '##############################', // 28
];
const MID = -64, UP = 64, ROOF = 144;

export function buildNeon(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'darkwall', roofTop: 300, crates: 'box',
    floors: {
      '.': { y: 0, mat: 'street' }, s: { y: 0, mat: 'slab' }, a: { y: 0, mat: 'slab' }, b: { y: 0, mat: 'slab' }, m: { y: MID, mat: 'street' },
      h: { y: 0, mat: 'slab', roof: ROOF }, i: { y: UP, mat: 'slab', roof: UP + 136 }, P: { y: UP, mat: 'slab' },
    },
    slopes: {
      1: { lo: MID, hi: 0, dir: '-z', mat: 'slab' }, 4: { lo: MID, hi: 0, dir: '+z', mat: 'street' },
      2: { lo: MID, hi: 0, dir: '-x', mat: 'slab', roof: ROOF }, 3: { lo: 0, hi: UP, dir: '-x', mat: 'slab' },
    },
    walls: { '#': { mats: ['tile', 'darkwall', 'shutter', 'tile'], h: 300 } },
  });
  // Mid: boxes to hold from, a stall in the middle.
  l.crate(11.4, 13.4, 72); l.crate(11.4, 14, 56); l.crate(18.6, 17.5, 72); l.crate(14.6, 15.2, 64); l.crate(15.1, 15.2, 56); l.crate(18.6, 11.4, 64);
  // Top mid and the ways out of the T spawn.
  l.crate(8, 20.4, 72); l.crate(19.6, 21.6, 72); l.crate(13.5, 22.4, 64); l.crate(21.5, 22.3, 72); l.crate(21.5, 22.85, 56);
  l.crate(8.5, 27.5, 72); l.crate(21.5, 25.5, 72); l.crate(21.5, 26.1, 60);
  // A ramp.
  l.crate(27.6, 20, 72); l.crate(27.6, 15.4, 64); l.crate(27.65, 12.4, 64);
  // A: the stack in front of the balcony, the default box, a low wall towards the connector.
  l.crate(24.4, 4.6, 80); l.crate(25.05, 4.6, 72, 0, 104); l.crate(22.4, 6.2, 72); l.crate(27.6, 2.5, 80); l.crate(27.6, 6.6, 72); l.crate(23.7, 7.5, 64); l.block(21.05, 2.9, 22.4, 3.05, 44, 'darkwall');
  l.pillar(25.5, 7.6, 18, 300, 'darkwall'); l.pillar(21.6, 7.9, 14, 300, 'darkwall');
  // B: van-sized block in the corner, the default pair, a bench in front of the apartments.
  l.crate(4.2, 5.2, 80); l.crate(4.85, 5.2, 64); l.crate(4.2, 5.2, 56, 80); l.crate(1.5, 2.6, 80); l.crate(7.5, 2.5, 72); l.crate(1.5, 7.3, 72, 0, 100); l.crate(6.6, 8.4, 64); l.block(2.6, 7.7, 4.6, 7.85, 40, 'darkwall');
  // The passages and the CT side.
  l.crate(8.5, 7.35, 56); l.crate(19.2, 8.6, 64); l.crate(11.5, 6.4, 60); l.crate(16.6, 9.5, 64); l.crate(12.6, 10.6, 56);
  l.crate(9.6, 4.4, 60); l.crate(18.8, 5.6, 64); l.crate(11.4, 1.5, 64); l.crate(17.6, 1.5, 72);
  // Apartments and palace.
  l.crate(1.5, 19.4, 60); l.crate(4.4, 14.4, 64); l.crate(3.3, 12.5, 56); l.crate(5.6, 22.4, 60); l.crate(21.4, 13.5, 56); l.crate(22.6, 17.4, 56);
  l.prop('Barrel_01', 11.2, 17.6); l.prop('barrel_03', 11.2, 18.1); l.prop('cardboard_box_01', 13.2, 11.2); l.prop('cardboard_box_01', 17.7, 3.7, 90); l.prop('cardboard_box_01', 23.2, 2.2);
  l.prop('Barrel_01', 24.3, 19.3); l.prop('barrel_03', 24.3, 19.8, 90); l.prop('cardboard_box_01', 26.3, 10.4); l.prop('wooden_crate_02', 7.75, 14.4);
  l.prop('Barrel_01', 7.75, 3.3); l.prop('old_tyre', 14.2, 24.2, 0, 0, true); l.prop('cardboard_box_01', 18.4, 20.2);
  // The roofed passages have their own light: pink on the way to B, blue on the way to A.
  const pink: Lamp['color'] = [1, 0.24, 0.62], blue: Lamp['color'] = [0.2, 0.75, 1], amber: Lamp['color'] = [1, 0.62, 0.25];
  const lamp = (c: number, r: number, y: number, color: Lamp['color'], yaw = 0): Lamp => ({ pos: vec3(l.X(c), y, l.Z(r)), kind: 'tube', color, yaw });
  return l.finish({
    name: 'de_neon', theme: 'neon', sunDir: vec3(-0.42, 0.72, 0.5), view: { pos: vec3(l.X(15), 120, l.Z(22.2)), yaw: 4, pitch: -8 },
    T: [[11, 26], [13, 26], [15, 26], [17, 26], [19, 26]], CT: [[12.5, 2.4], [14.5, 2], [16.5, 2.4], [13.5, 3.2], [15.5, 3.2]],
    A: [22, 3.2, 27, 7], B: [2, 3.2, 7, 7],
    spots: [[14.5, 4.9], [23.5, 5.5], [26.5, 3.6], [22.5, 7.5], [26.5, 7.8], [27, 11], [26, 18], [22, 15], [18.5, 7.8], [16, 10], [12, 9], [13.5, 11.5], [13, 16], [17, 14], [15, 21], [9, 7.8], [3, 6.2], [6, 4], [4, 10], [5.5, 13.5], [2, 17], [9.5, 22.8], [24.5, 22.8], [9.6, 5.3]],
    lanes: [[22.6, 5.4, 26.8, 5.4], [2, 6.2, 6.5, 6.2], [12.2, 14.2, 17.8, 14.2], [12, 4.9, 17, 4.9], [26.5, 13.5, 26.5, 18.5]],
    lamps: [
      lamp(2.5, 15.5, ROOF - 4, pink, 90), lamp(2.5, 18.6, ROOF - 4, pink, 90), lamp(3.4, 22.4, ROOF - 4, amber), lamp(6, 14.6, ROOF - 4, amber), lamp(8.6, 15.5, ROOF - 4, pink, 90), lamp(4, 9.8, ROOF - 4, pink),
      lamp(22, 12.6, UP + 132, blue, 90), lamp(22, 15.4, UP + 132, blue, 90), lamp(22, 17.8, UP + 132, blue, 90),
    ],
    signs: [
      { text: 'A', c: 20, r: 20.9, y: 190, yaw: -90, arrow: 'right' }, { text: 'A', c: 28, r: 21, y: 170, yaw: -90, arrow: 'left' }, { text: 'B', c: 7, r: 20.9, y: 190, yaw: 90, arrow: 'left' },
      { text: 'A', c: 19, r: 13.5, y: 140, yaw: -90, arrow: 'left' }, { text: 'B', c: 11, r: 13.2, y: 140, yaw: 90, arrow: 'right' }, { text: 'A', c: 18, r: 2.4, y: 190, yaw: -90, arrow: 'left' }, { text: 'B', c: 11, r: 2.4, y: 190, yaw: 90, arrow: 'right' },
    ],
  });
}
