/** What hangs on the walls and ceilings of the offices. Positions are in cells of the map's grid, turns in degrees. */
export const SHEET = 2048;
/** Places on the picture sheet: x, y, width, height. */
export const ART = { bulbs: [0, 0, 2048, 700], topo: [0, 704, 600, 640], poster1: [604, 704, 450, 640], poster2: [1058, 704, 450, 640], success: [1512, 704, 536, 400], world: [0, 1348, 1024, 390], future: [1028, 1348, 1020, 510], never: [1512, 1106, 536, 240], name: [0, 1742, 1024, 306] } as const;

/** Kind, cell, way it faces, height of its middle, size. */
export type Hung = [kind: 'art' | 'niche' | 'topo' | 'wave' | 'arches' | 'swirl' | 'rings', c: number, r: number, yaw: number, y: number, w: number, h: number, id?: keyof typeof ART];
type Box = [c0: number, r0: number, c1: number, r1: number];
interface Fit {
  /** Cell at the origin of the map. */
  at: [number, number];
  walls: Hung[];
  medallions: [c: number, r: number][];
  vents: [c: number, r: number][];
  /** Black and gold loop over the trees: the middles of its round ends. */
  loop: Box;
  /** Rails for the spots. */
  tracks: [c: number, r: number][];
  /** Air slots in side beams, facing right (1) or left (-1). */
  slots: [c: number, r: number, side: number][];
  /** Lines of light in the ceiling, as rectangles and single ones. */
  frames: Box[];
  lines: Box[];
}

/** The straight hall: everything on the left hangs on the right as well. */
const LEFT: Hung[] = [
  // Entry and lounge.
  ['art', 3.8, 1, 0, 112, 420, 144, 'bulbs'], ['niche', 6.4, 1, 0, 84, 60, 128], ['niche', 1, 2, 90, 84, 64, 128], ['topo', 1, 3.2, 90, 100, 112, 100], ['niche', 1, 4.5, 90, 84, 64, 128],
  ['topo', 1, 6.9, 90, 100, 112, 100], ['art', 1, 8.2, 90, 104, 84, 118, 'poster1'], ['art', 1, 9.5, 90, 104, 84, 118, 'poster2'], ['niche', 1, 11.4, 90, 84, 64, 128],
  // On the wall between the cabins, both sides of it, and inside.
  ['art', 2.1, 16.4453, 180, 104, 84, 118, 'poster1'], ['art', 3.6, 16.4453, 180, 104, 84, 118, 'poster2'], ['art', 2.9, 16.5547, 0, 104, 200, 149, 'success'], ['art', 1, 18.5, 90, 112, 330, 113, 'bulbs'], ['topo', 1, 13.2, 90, 100, 112, 100], ['niche', 1, 15.8, 90, 84, 64, 128], ['niche', 1, 20, 90, 84, 64, 128],
  // Beside the desk rows: blinds, lit niches and the board with wavy sides; another board closes the rows off.
  ['topo', 1, 21.55, 90, 100, 128, 100], ['niche', 1, 22.55, 90, 84, 62, 128], ['wave', 1, 23.75, 90, 100, 170, 128, 'future'], ['niche', 1, 24.95, 90, 84, 62, 128], ['topo', 1, 25.95, 90, 100, 128, 100],
  ['wave', 2.2, 26.9, 180, 100, 210, 136, 'never'], ['niche', 1.6, 27.1, 0, 84, 62, 128], ['niche', 2.8, 27.1, 0, 84, 62, 128],
  // Tan walls beside the 8: rings, the slogan, arches in relief. Behind it: the bulbs.
  ['swirl', 1, 28.35, 90, 108, 1, 1], ['art', 1, 30.1, 90, 142, 214, 82, 'world'], ['arches', 1, 30.75, 90, 0, 1, 1], ['niche', 1, 33.6, 90, 84, 62, 128], ['art', 4.4, 35, 180, 112, 420, 144, 'bulbs'], ['topo', 2, 35, 180, 100, 112, 100], ['niche', 6.8, 35, 180, 84, 60, 128],
];
const both = <T>(list: T[], f: (v: T) => T): T[] => [...list, ...list.map(f)];
const OFFICE2: Fit = {
  at: [8, 18], medallions: [[6.85, 30], [10.15, 30]], vents: [[4.1, 7.6], [12.9, 7.6], [4.1, 10.5], [12.9, 10.5], [8.5, 31.9], [8.5, 28.1]], loop: [5.6, 9, 11.4, 9],
  tracks: [2.8, 5.55, 11.45, 14.2].flatMap((c) => [22.35, 24.85].map((r): [number, number] => [c, r])),
  slots: [[1.55, 1], [15.45, -1]].flatMap(([c, s]) => [22.4, 24.9].map((r): [number, number, number] => [c, r, s])),
  // Rectangles of light over the entry, in the cabins, and in each bay between the beams over the desk rows.
  frames: [[1.7, 1.5, 15.3, 4.6], ...[1.6, 11.6].flatMap((c): Box[] => [[c, 13.1, c + 3.8, 15.9], [c, 17.1, c + 3.8, 19.9]]), ...[[21.1, 23.25], [24.2, 25.65]].flatMap(([r0, r1]): Box[] => [[2, r0, 6.35, r1], [7, r0, 10, r1], [10.65, r0, 15, r1]])], lines: [[6.5, 12.9, 6.5, 20.2], [10.5, 12.9, 10.5, 20.2]],
  walls: [
    ...both(LEFT, ([kind, c, r, yaw, ...rest]) => [kind, 17 - c, r, -yaw, ...rest] as Hung),
    ['art', 8.5, 1, 0, 118, 250, 84, 'name'], ['art', 8.5, 5, 180, 104, 220, 74, 'name'], ['rings', 8.5, 6, 0, 94, 1, 1], ['art', 8.5, 35, 180, 118, 250, 84, 'name'],
  ],
};
/** By the name of the map. */
export const FITS: Record<string, Fit> = { de_office2: OFFICE2 };
