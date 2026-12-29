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

const OFFICE: Fit = {
  at: [14, 12], medallions: [[5.5, 7], [22.5, 3.2]], loop: [21.6, 5.8, 24.4, 8.2],
  tracks: [12.1, 13.9, 15.1, 16.9].flatMap((c) => [8.4, 10.9, 13.4].map((r): [number, number] => [c, r])),
  slots: [[11.55, 1], [17.45, -1]].flatMap(([c, s]) => [8.4, 10.9, 13.4].map((r): [number, number, number] => [c, r, s])),
  frames: [[11.6, 1.5, 17.4, 4.5], [9.6, 19.6, 19.4, 22.4], [5.5, 13.5, 9.5, 15.5], [19.5, 13.5, 23.5, 15.5]],
  lines: [[1.5, 17.35, 27.5, 17.35], [1.5, 18.65, 27.5, 18.65], [1.6, 12.5, 1.6, 16.8], [3.4, 12.5, 3.4, 16.8], [25.6, 12.5, 25.6, 16.8], [27.4, 12.5, 27.4, 16.8]],
  doors: [[10, 3, 0, 2], [10, 8, 0, 2], [18, 3, 0, 2], [21, 12, 1, 2], [4, 14, 0, 1], [10, 14, 0, 1], [18, 14, 0, 1]],
  walls: [
    // Hall: bulbs on the long walls, the slogan by the arches.
    ['art', 7, 12, 180, 112, 420, 144, 'bulbs'], ['art', 3.4, 2, 0, 112, 420, 144, 'bulbs'], ['topo', 8.3, 2, 0, 100, 96, 110], ['topo', 1, 3.6, 90, 100, 96, 110], ['niche', 1, 5, 90, 84, 64, 128], ['topo', 1, 6.4, 90, 100, 96, 110], ['niche', 1, 7.8, 90, 84, 64, 128], ['topo', 1, 9.2, 90, 100, 96, 110], ['niche', 1, 10.6, 90, 84, 64, 128],
    ['art', 10, 6.1, -90, 122, 210, 80, 'world'], ['arches', 10, 6.9, -90, 0, 1, 1], ['niche', 10, 10.6, -90, 84, 64, 128],
    // Lounge.
    ['rings', 22.5, 2, 0, 96, 1, 1], ['niche', 20.3, 2, 0, 88, 60, 140], ['niche', 24.7, 2, 0, 88, 60, 140], ['art', 26.6, 2, 0, 104, 78, 110, 'poster1'], ['art', 28, 4.5, -90, 104, 84, 118, 'poster2'], ['niche', 28, 6.4, -90, 84, 64, 128], ['topo', 28, 8.4, -90, 104, 96, 110], ['niche', 28, 11.2, -90, 84, 64, 128],
    ['glass', 20, 12, 180, 88, 232, 160], ['art', 20, 12, 180, 96, 124, 92, 'success'], ['topo', 19, 10.7, 90, 100, 96, 110], ['niche', 19, 5.4, 90, 84, 56, 128],
    // Mid.
    ['topo', 11, 10.8, 90, 100, 110, 96], ['art', 11, 12.3, 90, 104, 190, 96, 'future'], ['niche', 11, 13.4, 90, 84, 60, 128], ['niche', 11, 15.5, 90, 84, 60, 128],
    ['topo', 18, 9.6, -90, 100, 110, 96], ['niche', 18, 10.9, -90, 84, 60, 128], ['glass', 18, 12.9, -90, 88, 232, 160], ['art', 18, 12.9, -90, 96, 124, 92, 'success'], ['niche', 18, 15.6, -90, 84, 60, 128],
    ['art', 14.5, 5, 180, 104, 220, 74, 'name'], ['art', 14.5, 7, 0, 110, 260, 100, 'world'], ['art', 14.5, 16, 180, 110, 230, 116, 'future'], ['art', 14.5, 17, 0, 104, 220, 74, 'name'], ['art', 14.5, 1, 0, 118, 250, 84, 'name'],
    ['topo', 12.5, 1, 0, 100, 96, 110], ['topo', 16.5, 1, 0, 100, 96, 110], ['niche', 11, 5.6, 90, 84, 60, 128], ['niche', 18, 5.6, -90, 84, 60, 128],
    // Cabin and meeting room.
    ['art', 6.4, 13, 0, 112, 110, 150, 'poster1'], ['glass', 8.6, 13, 0, 88, 232, 160], ['topo', 5.8, 16, 180, 100, 96, 110], ['art', 24, 14.5, -90, 108, 190, 96, 'future'], ['topo', 19.8, 16, 180, 100, 96, 110], ['art', 21.6, 16, 180, 108, 240, 82, 'bulbs'], ['topo', 23.4, 16, 180, 100, 96, 110], ['art', 19, 15.5, 90, 104, 78, 110, 'poster2'],
    // Corridors and pantry.
    ['topo', 1, 12.8, 90, 100, 96, 110], ['niche', 1, 16.1, 90, 84, 60, 128], ['art', 4, 13, -90, 104, 78, 110, 'poster2'], ['niche', 4, 15.6, -90, 84, 60, 128], ['niche', 25, 13, 90, 84, 60, 128], ['art', 25, 14.6, 90, 104, 78, 110, 'poster1'], ['topo', 28, 12.8, -90, 100, 96, 110], ['niche', 28, 15.8, -90, 84, 60, 128],
    ['art', 7.6, 17, 0, 108, 330, 113, 'bulbs'], ['topo', 5, 17, 0, 100, 96, 110], ['art', 21.4, 17, 0, 108, 330, 113, 'bulbs'], ['topo', 24, 17, 0, 100, 96, 110], ['niche', 2.4, 19, 180, 84, 64, 128], ['topo', 4, 19, 180, 100, 96, 110], ['art', 7.8, 19, 180, 114, 230, 84, 'world'], ['niche', 26.6, 19, 180, 84, 64, 128], ['topo', 25, 19, 180, 100, 96, 110], ['art', 21, 19, 180, 114, 230, 84, 'world'],
    ['niche', 9, 20.6, 90, 84, 60, 128], ['topo', 9, 22, 90, 100, 96, 110], ['niche', 20, 20.6, -90, 84, 60, 128], ['topo', 20, 22, -90, 100, 96, 110], ['art', 14.5, 23, 180, 118, 250, 84, 'name'], ['niche', 11.4, 23, 180, 84, 60, 128], ['niche', 17.6, 23, 180, 84, 60, 128],
  ],
};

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
export const FITS: Record<string, Fit> = { de_office: OFFICE, de_office2: OFFICE2 };
