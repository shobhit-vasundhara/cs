import { vec3 } from '../math/vec3.ts';
import { Layout } from './layout.ts';
import type { MapDef } from './types.ts';

/**
 * de_temple: a ruined city in the jungle. The way to B is one winding lane that both teams fight over from the first second. A opens
 * to mid, to the arch, and to the galleries, whose balcony looks down on the site. CTs start next to A, so B has to
 * be held or taken back. Ts start south-west, CTs north-east.
 */
const ROWS = [
  '##############################', // 0
  '##bbbbbbbbb#########.......###', // 1
  '##bbbbbbbbb#########.......###', // 2
  '##bbbbbbbbb66...............##', // 3
  '##bbbbbbbbb66...............##', // 4
  '##bbbbbbbbb####..###.......###', // 5
  '##bbbbbbbbb####..#####..##..##', // 6
  '##bbbbbbbbb####..#####..##..##', // 7
  '#####55########..#####..##..##', // 8
  '#####55########..###aaaaaaaa##', // 9
  '#####...#######..###aaaaaaaa##', // 10
  '######...######.....aaaaaaaa##', // 11
  '######...######.....aaaaaaaa##', // 12
  '#######...#####hh###aaaaaaaa##', // 13
  '#######...#####hh###aaaaaaaa##', // 14
  '#######...###......#aaaaaaaa##', // 15
  '#######...###......#aaaaaaaa##', // 16
  '#######...............##PP####', // 17
  '#######...............##ii####', // 18
  '#######...............##ii####', // 19
  '#######...####..######iiii####', // 20
  '#######...####..######iiii####', // 21
  '#######.........77iiiiiiii####', // 22
  '#######.........77iiiiiiii####', // 23
  '##..........##################', // 24
  '##..........##################', // 25
  '##..........##################', // 26
  '##..........##################', // 27
  '##############################', // 28
];
const B_UP = 48, FLAT = 72;

export function buildTemple(): MapDef {
  const l = new Layout({
    rows: ROWS, base: 'ruin', roofTop: 304, crates: 'idol',
    floors: {
      '.': { y: 0, mat: 'jungle' }, a: { y: 0, mat: 'flag' }, b: { y: B_UP, mat: 'flag' }, h: { y: 0, mat: 'flag', roof: 160 },
      i: { y: FLAT, mat: 'flag', roof: FLAT + 136 }, P: { y: FLAT, mat: 'flag' },
    },
    slopes: {
      5: { lo: 0, hi: B_UP, dir: '-z', mat: 'flag' }, 6: { lo: 0, hi: B_UP, dir: '-x', mat: 'flag' }, 7: { lo: 0, hi: FLAT, dir: '+x', mat: 'flag', roof: FLAT + 136 },
    },
    walls: { '#': { mats: ['ruin', 'glyph', 'ruin'], h: 304 } },
  });
  // The lane to B: fallen blocks half-way, at the bend and at the top.
  l.crate(9.55, 14.4, 72); l.crate(7.45, 16.6, 64); l.crate(6.45, 12.5, 72); l.crate(8.6, 11.35, 56); l.crate(5.4, 10.5, 60);
  // B: the old well, tombs at the back, blocks near the way in.
  l.pillar(6.4, 4.6, 58, 34, 'ruin'); l.pillar(6.4, 4.6, 16, 96, 'glyph');
  l.crate(2.5, 1.6, 80); l.crate(3.15, 1.6, 64); l.crate(10.5, 1.6, 80); l.crate(8.6, 6.8, 72); l.crate(2.5, 7.4, 72, 0, 100); l.crate(4.2, 3, 64); l.crate(10.6, 5.6, 60); l.block(8.4, 2.7, 10, 2.85, 42, 'ruin');
  // Mid and the arch.
  l.crate(12.5, 17.4, 72); l.crate(12.5, 17.95, 56); l.crate(16.4, 19.6, 72); l.crate(20.5, 19.55, 80); l.crate(13.5, 15.5, 64); l.crate(18.6, 15.4, 72); l.crate(7.5, 21.4, 60);
  l.crate(15.4, 9.5, 64); l.crate(16.6, 6.5, 60); l.crate(17.8, 11.35, 60);
  // A: default boxes in the middle, the low wall of the graveyard, a truck-sized block by the long side.
  l.crate(23.4, 12.4, 80); l.crate(24.05, 12.4, 64); l.crate(23.4, 12.4, 52, 80); l.crate(27.5, 9.5, 80); l.crate(27.5, 15.6, 72); l.crate(20.5, 9.5, 72); l.crate(25.6, 15.6, 64); l.crate(20.6, 14.4, 64);
  l.block(25.6, 10.4, 25.75, 12.2, 44, 'ruin'); l.block(21.6, 14.9, 23.2, 15.05, 44, 'ruin');
  // CT side.
  l.crate(20.5, 1.5, 72); l.crate(26.5, 1.5, 72); l.crate(14, 4.6, 64); l.crate(18.6, 3.4, 60); l.crate(23.6, 7.5, 60); l.crate(26.4, 6.4, 56);
  // T side and the galleries.
  l.crate(2.6, 24.6, 72); l.crate(11.5, 24.5, 64); l.crate(11.6, 27.5, 72); l.crate(12.5, 22.4, 64); l.crate(19.6, 22.4, 56); l.crate(22.4, 20.4, 56); l.crate(25.6, 22.5, 60);
  l.prop('ceramic_pot', 3.4, 7.7); l.prop('ceramic_pot', 9.4, 1.4, 90); l.prop('ceramic_pot', 9.75, 13.3); l.prop('ceramic_pot', 5.25, 10.95, 90); l.prop('ceramic_pot', 7.3, 13.4);
  l.prop('ceramic_pot', 21.7, 17.3); l.prop('ceramic_pot', 13.3, 16.8); l.prop('ceramic_pot', 27.7, 12.9); l.prop('old_military_crate', 27.55, 13.6, 90); l.prop('ceramic_pot', 22.4, 5.7); l.prop('wooden_crate_02', 18.6, 23.6, 90);
  return l.finish({
    name: 'de_temple', theme: 'temple', sunDir: vec3(0.5, 0.74, 0.44), view: { pos: vec3(l.X(8.6), 116, l.Z(19.6)), yaw: 2, pitch: -4 },
    T: [[4, 25.6], [6, 25.6], [8, 25.6], [5, 26.8], [7, 26.8]], CT: [[21.5, 2.6], [23.5, 2.4], [25.5, 2.6], [22.5, 3.6], [24.5, 3.6]],
    A: [21.4, 10, 26.8, 14.8], B: [3, 2, 9.6, 7],
    spots: [[22, 4.8], [22.5, 10.6], [26.6, 11.2], [24.5, 14.4], [21, 16.5], [27, 7.5], [16, 11.8], [16, 7.5], [16, 14], [15, 18.5], [19.5, 17.6], [10.6, 18.6], [8.5, 15.4], [7.5, 11.8], [6, 10.4], [5, 6.5], [8, 3.6], [3.2, 3.6], [15, 3.6], [8.6, 21.5], [14.8, 21], [20, 23.3], [24.5, 21.4], [25, 18.5]],
    lanes: [[21.6, 11.2, 25, 11.2], [3.2, 6.2, 7.8, 6.2], [9.4, 18.6, 15.4, 18.6], [21, 4.7, 26, 4.7], [8.5, 15.2, 8.5, 18.2]],
    signs: [
      { text: 'B', c: 10, r: 20.6, y: 190, yaw: -90, arrow: 'left' }, { text: 'A', c: 7, r: 18.6, y: 190, yaw: 90, arrow: 'right' }, { text: 'A', c: 20.6, r: 20, y: 190, yaw: 180, arrow: 'left' },
      { text: 'B', c: 13.4, r: 3, y: 190, yaw: 0, arrow: 'left' }, { text: 'A', c: 15, r: 10.5, y: 190, yaw: 90, arrow: 'right' }, { text: 'B', c: 10, r: 15.6, y: 190, yaw: -90, arrow: 'left' }, { text: 'A', c: 20, r: 1.9, y: 190, yaw: 90, arrow: 'left' },
    ],
  });
}
