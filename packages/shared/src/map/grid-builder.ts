import { type Brush, boxBrush } from '../physics/brush.ts';

/**
 * Author maps as a character grid (one cell = `cell` units) and turn it into
 * a small number of box brushes with greedy rectangle merging. Row 0 is the
 * north edge (-Z); column 0 is the west edge (-X).
 */
export interface GridSpec {
  rows: string[];
  cell: number;
  /** World x of column 0's west edge, world z of row 0's north edge. */
  originX: number;
  originZ: number;
}

export interface Rect {
  c0: number;
  r0: number;
  c1: number; // inclusive
  r1: number; // inclusive
}

export function cellX(g: GridSpec, c: number): number {
  return g.originX + c * g.cell;
}
export function cellZ(g: GridSpec, r: number): number {
  return g.originZ + r * g.cell;
}

/** Greedy merge of all cells for which `match(ch, c, r)` is true and `key` is equal. */
export function mergeCells(g: GridSpec, key: (ch: string, c: number, r: number) => string | null): Map<string, Rect[]> {
  const h = g.rows.length, w = g.rows[0].length;
  const used: boolean[][] = Array.from({ length: h }, () => new Array<boolean>(w).fill(false));
  const out = new Map<string, Rect[]>();
  const k = (c: number, r: number) => (r < 0 || r >= h || c < 0 || c >= w ? null : key(g.rows[r][c], c, r));
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      if (used[r][c]) continue;
      const kk = k(c, r);
      if (kk === null) continue;
      let c1 = c;
      while (c1 + 1 < w && !used[r][c1 + 1] && k(c1 + 1, r) === kk) c1++;
      let r1 = r;
      outer: while (r1 + 1 < h) {
        for (let x = c; x <= c1; x++) if (used[r1 + 1][x] || k(x, r1 + 1) !== kk) break outer;
        r1++;
      }
      for (let y = r; y <= r1; y++) for (let x = c; x <= c1; x++) used[y][x] = true;
      let list = out.get(kk);
      if (!list) out.set(kk, (list = []));
      list.push({ c0: c, r0: r, c1, r1 });
    }
  }
  return out;
}

export function rectBrush(g: GridSpec, rc: Rect, y0: number, y1: number, material: string): Brush {
  return boxBrush(cellX(g, rc.c0), y0, cellZ(g, rc.r0), cellX(g, rc.c1 + 1), y1, cellZ(g, rc.r1 + 1), material);
}

export function validateGrid(g: GridSpec): void {
  const w = g.rows[0].length;
  g.rows.forEach((row, i) => {
    if (row.length !== w) throw new Error(`grid row ${i} has width ${row.length}, expected ${w}`);
  });
}
