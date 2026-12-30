/** What hangs on the walls and ceilings of the offices. Positions are in cells of the map's grid, turns in degrees. */
export const SHEET = 2048;
/** Places on the picture sheet: x, y, width, height. */
export const ART = { bulbs: [0, 0, 2048, 700], topo: [0, 704, 600, 640], poster1: [604, 704, 450, 640], poster2: [1058, 704, 450, 640], success: [1512, 704, 536, 400], world: [0, 1348, 1024, 390], future: [1028, 1348, 1020, 510], name: [0, 1742, 1024, 306] } as const;

/** Kind, cell, way it faces, height of its middle, size. */
export type Hung = [kind: 'art' | 'niche' | 'topo' | 'glass' | 'arches' | 'rings', c: number, r: number, yaw: number, y: number, w: number, h: number, id?: keyof typeof ART];
type Box = [c0: number, r0: number, c1: number, r1: number];
interface Fit {
  /** Cell at the origin of the map. */
  at: [number, number];
  walls: Hung[];
  medallions: [c: number, r: number][];
  /** Black and gold loop over the trees: the middles of its round ends. */
  loop: Box;
  /** Rails for the spots. */
  tracks: [c: number, r: number][];
  /** Air slots in side beams, facing right (1) or left (-1). */
  slots: [c: number, r: number, side: number][];
  /** Lines of light in the ceiling, as rectangles and single ones. */
  frames: Box[];
  lines: Box[];
  /** Doorways: first cell, whether the wall runs along X, width in cells. */
  doors: [c: number, r: number, along: number, n: number][];
}

/** The straight hall: everything on the left hangs on the right as well. */
const LEFT: Hung[] = [
  // Entry and lounge.
  ['art', 3.8, 1, 0, 112, 420, 144, 'bulbs'], ['niche', 6.4, 1, 0, 84, 60, 128], ['niche', 1, 2, 90, 84, 64, 128], ['topo', 1, 3.2, 90, 100, 96, 110], ['niche', 1, 4.5, 90, 84, 64, 128],
  ['topo', 1, 6.9, 90, 100, 96, 110], ['art', 1, 8.2, 90, 104, 84, 118, 'poster1'], ['art', 1, 9.5, 90, 104, 84, 118, 'poster2'], ['niche', 1, 11, 90, 84, 64, 128], ['topo', 2, 12, 180, 100, 96, 110],
  // Glass fronts of the cabins, and what hangs inside.
  ['glass', 6, 13, 90, 88, 232, 160], ['glass', 6, 16.5, 90, 88, 350, 160], ['art', 6, 16.5, 90, 96, 134, 100, 'success'], ['glass', 6, 20, 90, 88, 232, 160],
  ['art', 2, 13, 0, 104, 84, 118, 'poster1'], ['niche', 4, 16, 180, 84, 64, 128], ['topo', 4, 17, 0, 100, 96, 110], ['art', 1, 18.5, 90, 112, 330, 113, 'bulbs'], ['art', 2, 20, 180, 104, 84, 118, 'poster2'],
  // Desk rows and the panel behind them.
  ['art', 2, 21, 0, 110, 230, 115, 'future'], ['topo', 1, 21.8, 90, 100, 96, 110], ['niche', 1, 23, 90, 84, 64, 128], ['topo', 1, 24.2, 90, 100, 96, 110], ['niche', 1, 25.5, 90, 84, 64, 128], ['glass', 2.2, 26.9, 180, 88, 232, 160], ['art', 2.2, 26.9, 180, 96, 124, 92, 'success'], ['niche', 2.2, 27.1, 0, 84, 64, 128],
  // Beside the 8: the slogan over arches in relief. Behind it: the bulbs.
  ['art', 1, 29, 90, 136, 210, 80, 'world'], ['arches', 1, 30.3, 90, 0, 1, 1], ['niche', 1, 27.8, 90, 84, 64, 128], ['art', 4.4, 35, 180, 112, 420, 144, 'bulbs'], ['topo', 2, 35, 180, 100, 96, 110], ['niche', 6.8, 35, 180, 84, 60, 128],
];
const both = <T>(list: T[], f: (v: T) => T): T[] => [...list, ...list.map(f)];
const OFFICE2: Fit = {
  at: [8, 18], medallions: [[6.85, 30], [10.15, 30]], loop: [5.6, 9, 11.4, 9],
  tracks: [2.8, 4.35, 5.9, 11.1, 12.65, 14.2].flatMap((c) => [22.6, 24.9].map((r): [number, number] => [c, r])),
  slots: [[1.55, 1], [15.45, -1]].flatMap(([c, s]) => [22.4, 24.9].map((r): [number, number, number] => [c, r, s])),
  frames: [[1.7, 1.5, 15.3, 4.6], [1.5, 13.5, 4.5, 15.5], [12.5, 13.5, 15.5, 15.5], [1.5, 17.5, 4.5, 19.5], [12.5, 17.5, 15.5, 19.5]], lines: [[6.5, 12.6, 6.5, 20.6], [10.5, 12.6, 10.5, 20.6]],
  doors: [[3, 12, 1, 2], [12, 12, 1, 2], [3, 20, 1, 2], [12, 20, 1, 2], [1, 16, 1, 2], [14, 16, 1, 2], [5, 14, 0, 1], [11, 14, 0, 1], [5, 18, 0, 1], [11, 18, 0, 1]],
  walls: [
    ...both(LEFT, ([kind, c, r, yaw, ...rest]) => [kind, 17 - c, r, -yaw, ...rest] as Hung),
    ['art', 8.5, 1, 0, 118, 250, 84, 'name'], ['art', 8.5, 5, 180, 104, 220, 74, 'name'], ['rings', 8.5, 6, 0, 94, 1, 1], ['art', 8.5, 35, 180, 118, 250, 84, 'name'],
  ],
};
/** By the name of the map. */
export const FITS: Record<string, Fit> = { de_office2: OFFICE2 };
