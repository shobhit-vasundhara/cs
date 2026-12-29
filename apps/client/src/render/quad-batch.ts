import * as pc from 'playcanvas';

interface P3 { x: number; y: number; z: number }

/** Many textured, coloured quads in one draw call, rebuilt on the CPU. */
export class QuadBatch {
  readonly entity: pc.Entity;
  /** The same quads in meshes of growing size: uploading room for thousands to show ten shadows wastes the bus. */
  private readonly sizes: { max: number; mesh: pc.Mesh; mi: pc.MeshInstance }[];
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly uv: Float32Array;
  private readonly max: number;
  private n = 0;

  constructor(app: pc.AppBase, name: string, max: number, mat: pc.Material, order: number, layers?: number[]) {
    this.max = max;
    this.pos = new Float32Array(max * 12);
    this.col = new Float32Array(max * 16);
    this.uv = new Float32Array(max * 8);
    this.sizes = [...new Set([64, 512, max])].filter((k) => k <= max).map((k) => this.make(app, k, mat, order));
    this.entity = new pc.Entity(name);
    this.entity.addComponent('render', { meshInstances: this.sizes.map((k) => k.mi), castShadows: false, receiveShadows: false, ...(layers && { layers }) });
    this.entity.enabled = false;
    app.root.addChild(this.entity);
  }

  private make(app: pc.AppBase, max: number, mat: pc.Material, order: number): { max: number; mesh: pc.Mesh; mi: pc.MeshInstance } {
    const idx = new Uint32Array(max * 6), nrm = new Float32Array(max * 12);
    for (let i = 0; i < max; i++) {
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
      for (let k = 0; k < 4; k++) nrm[i * 12 + k * 3 + 1] = 1;
    }
    const m = new pc.Mesh(app.graphicsDevice);
    m.clear(true, false, max * 4, max * 6);
    m.setPositions(this.pos, 3, max * 4);
    m.setNormals(nrm);
    m.setUvs(0, this.uv, 2, max * 4);
    m.setColors(this.col, 4, max * 4);
    m.setIndices(idx);
    m.update(pc.PRIMITIVE_TRIANGLES, false);
    m.aabb = new pc.BoundingBox(new pc.Vec3(), new pc.Vec3(20000, 20000, 20000));
    const mi = new pc.MeshInstance(m, mat);
    mi.cull = false;
    mi.drawBucket = order;
    return { max, mesh: m, mi };
  }

  begin(): void { this.n = 0; }

  /** Quad centred at c with half-axes a and b; atlas tile `t` of an 8x8 sheet. */
  add(cx: number, cy: number, cz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number, r: number, g: number, b: number, alpha: number): void {
    if (this.n >= this.max) return;
    const i = this.n++, p = this.pos, o = i * 12;
    p[o] = cx - ax - bx; p[o + 1] = cy - ay - by; p[o + 2] = cz - az - bz;
    p[o + 3] = cx + ax - bx; p[o + 4] = cy + ay - by; p[o + 5] = cz + az - bz;
    p[o + 6] = cx + ax + bx; p[o + 7] = cy + ay + by; p[o + 8] = cz + az + bz;
    p[o + 9] = cx - ax + bx; p[o + 10] = cy - ay + by; p[o + 11] = cz - az + bz;
    this.paint(i, t, r, g, b, alpha);
  }

  /** Any four corners: along the bottom of the tile from left to right, then back along the top. */
  corners(p0: P3, p1: P3, p2: P3, p3: P3, t: number, r: number, g: number, b: number, alpha: number): void {
    if (this.n >= this.max) return;
    const i = this.n++, p = this.pos;
    let o = i * 12;
    for (let k = 0; k < 4; k++) { const v = k === 0 ? p0 : k === 1 ? p1 : k === 2 ? p2 : p3; p[o++] = v.x; p[o++] = v.y; p[o++] = v.z; }
    this.paint(i, t, r, g, b, alpha);
  }

  private paint(i: number, t: number, r: number, g: number, b: number, alpha: number): void {
    const u = (t % 8) / 8 + 0.002, v = Math.floor(t / 8) / 8 + 0.002, s = 0.121;
    // Written one by one: an array per quad would be thousands a second for the garbage collector.
    const q = this.uv, w = i * 8, c = this.col;
    q[w] = u; q[w + 1] = v; q[w + 2] = u + s; q[w + 3] = v; q[w + 4] = u + s; q[w + 5] = v + s; q[w + 6] = u; q[w + 7] = v + s;
    for (let k = i * 16, e = k + 16; k < e; k += 4) { c[k] = r; c[k + 1] = g; c[k + 2] = b; c[k + 3] = alpha; }
  }

  end(): void {
    this.entity.enabled = this.n > 0;
    if (!this.n) return;
    const use = this.sizes.find((k) => k.max >= this.n)!, m = use.mesh;
    for (const k of this.sizes) k.mi.visible = k === use;
    m.setPositions(this.pos, 3, use.max * 4);
    m.setUvs(0, this.uv, 2, use.max * 4);
    m.setColors(this.col, 4, use.max * 4);
    m.update(pc.PRIMITIVE_TRIANGLES, false);
    m.primitive[0].count = this.n * 6;
  }
}
