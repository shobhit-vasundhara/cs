import { vec3 } from '@sandline/shared/math/vec3.ts';
import { type CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';

/** The points of a falling body, in this order. */
export const JOINT = { hips: 0, chest: 1, head: 2, armL: 3, elbowL: 4, handL: 5, armR: 6, elbowR: 7, handR: 8, legL: 9, kneeL: 10, footL: 11, legR: 12, kneeR: 13, footR: 14 } as const;
const J = JOINT, COUNT = 15;
/** Half the thickness of the body around each point, units. */
const THICK = [5, 5.5, 4.2, 4, 2.6, 2.2, 4, 2.6, 2.2, 4.6, 3.2, 2.4, 4.6, 3.2, 2.4];
/** How much of a push each point takes: the trunk is heavier than hands and feet. */
const LIGHT = [0.6, 0.6, 0.9, 0.8, 1.2, 1.5, 0.8, 1.2, 1.5, 0.7, 1.1, 1.4, 0.7, 1.1, 1.4];
const STEP = 1 / 60, GRAVITY = 800, FASTEST = 900;

/** Keeps two points between `lo` and `hi` apart. `k`: how firmly, 0 to 1. */
interface Link { a: number; b: number; lo: number; hi: number; k: number }

/**
 * A body without life: points with weight, held together by links, falling onto the map. Steps are of fixed length, so
 * it falls the same at any frame rate. It knows nothing of the skeleton; Character turns the points into bones.
 */
export class Ragdoll {
  readonly p: Float64Array;
  private readonly was: Float64Array;
  private readonly v = new Float64Array(COUNT * 3);
  private readonly links: Link[] = [];
  private readonly world: CollisionWorld;
  private readonly tr = createTrace();
  private left = 0;
  private quiet = 0;
  private age = 0;
  /** Lies still. Nothing is computed any more. */
  rest = false;

  /** `at`: the points as they are at the moment of death. `sizes`: length of upper arm, forearm, thigh and shin. */
  constructor(at: ArrayLike<number>, sizes: { arm: number; fore: number; thigh: number; shin: number }, vel: { x: number; y: number; z: number }, world: CollisionWorld) {
    this.p = Float64Array.from(at);
    this.was = Float64Array.from(at);
    this.world = world;
    for (let i = 0; i < COUNT; i++) { this.v[i * 3] = vel.x; this.v[i * 3 + 1] = vel.y; this.v[i * 3 + 2] = vel.z; }
    const now = (a: number, b: number) => this.apart(a, b), rod = (a: number, b: number, d = now(a, b), k = 1) => this.links.push({ a, b, lo: d, hi: d, k });
    // Shoulders and hips are stiff triangles with the spine; between them the back bends and twists a little.
    rod(J.armL, J.armR); rod(J.chest, J.armL); rod(J.chest, J.armR); rod(J.legL, J.legR); rod(J.hips, J.legL); rod(J.hips, J.legR); rod(J.hips, J.chest);
    for (const [a, b] of [[J.armL, J.legL], [J.armR, J.legR], [J.armL, J.legR], [J.armR, J.legL]]) this.links.push({ a, b, lo: now(a, b) * 0.86, hi: now(a, b) * 1.08, k: 0.5 });
    rod(J.chest, J.head);
    for (const s of [J.armL, J.armR]) this.links.push({ a: J.head, b: s, lo: now(J.head, s) * 0.8, hi: now(J.head, s) * 1.25, k: 0.6 });
    this.links.push({ a: J.head, b: J.hips, lo: now(J.head, J.hips) * 0.88, hi: 1e9, k: 0.6 });
    for (const [s, e, h] of [[J.armL, J.elbowL, J.handL], [J.armR, J.elbowR, J.handR]]) { rod(s, e, sizes.arm); rod(e, h, sizes.fore); this.links.push({ a: s, b: h, lo: (sizes.arm + sizes.fore) * 0.42, hi: 1e9, k: 0.8 }); }
    for (const [t, k, f] of [[J.legL, J.kneeL, J.footL], [J.legR, J.kneeR, J.footR]]) {
      rod(t, k, sizes.thigh); rod(k, f, sizes.shin);
      this.links.push({ a: t, b: f, lo: (sizes.thigh + sizes.shin) * 0.45, hi: 1e9, k: 0.8 }, { a: k, b: J.chest, lo: sizes.thigh * 0.95, hi: 1e9, k: 0.5 });
    }
    // Limbs do not sink into each other.
    this.links.push({ a: J.kneeL, b: J.kneeR, lo: 7, hi: 1e9, k: 0.6 }, { a: J.footL, b: J.footR, lo: 6, hi: 1e9, k: 0.6 });
    for (const h of [J.handL, J.handR]) this.links.push({ a: h, b: J.hips, lo: 9, hi: 1e9, k: 0.5 }, { a: h, b: J.chest, lo: 9, hi: 1e9, k: 0.5 });
  }

  /** Hit one point. */
  push(i: number, x: number, y: number, z: number): void { const o = i * 3, k = LIGHT[i]; this.v[o] += x * k; this.v[o + 1] += y * k; this.v[o + 2] += z * k; }

  private apart(a: number, b: number): number { const p = this.p; return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]); }

  step(dt: number): void {
    if (this.rest) return;
    this.left = Math.min(0.1, this.left + dt);
    while (this.left >= STEP && !this.rest) { this.left -= STEP; this.once(); }
  }

  private once(): void {
    const { p, was, v } = this;
    this.age += STEP;
    was.set(p);
    for (let i = 0; i < COUNT * 3; i += 3) {
      v[i + 1] -= GRAVITY * STEP;
      const s = Math.hypot(v[i], v[i + 1], v[i + 2]), k = 0.992 * Math.min(1, FASTEST / (s || 1));
      for (let c = i; c < i + 3; c++) { v[c] *= k; p[c] += v[c] * STEP; }
    }
    for (let round = 0; round < 2; round++) {
      for (let n = 0; n < 6; n++) { for (const l of this.links) this.hold(l); this.knees(); }
      for (let i = 0; i < COUNT; i++) this.collide(i);
    }
    let most = 0;
    for (let i = 0; i < COUNT * 3; i++) { v[i] = (p[i] - was[i]) / STEP; most = Math.max(most, Math.abs(v[i])); }
    // Rub along what is touched, or it would glide.
    for (let i = 0; i < COUNT; i++) if (this.touching[i]) for (let c = i * 3; c < i * 3 + 3; c++) v[c] *= 0.72;
    this.quiet = most < 14 ? this.quiet + STEP : 0;
    if (this.quiet > 0.35 || this.age > 5) this.rest = true;
  }
  private readonly touching = new Uint8Array(COUNT);

  private hold({ a, b, lo, hi, k }: Link): void {
    const p = this.p, i = a * 3, j = b * 3, x = p[j] - p[i], y = p[j + 1] - p[i + 1], z = p[j + 2] - p[i + 2], d = Math.hypot(x, y, z) || 1e-6;
    const off = d < lo ? d - lo : d > hi ? d - hi : 0;
    if (!off) return;
    const wa = LIGHT[a], wb = LIGHT[b], f = (off / d / (wa + wb)) * k;
    p[i] += x * f * wa; p[i + 1] += y * f * wa; p[i + 2] += z * f * wa;
    p[j] -= x * f * wb; p[j + 1] -= y * f * wb; p[j + 2] -= z * f * wb;
  }

  /** Knees fold forwards only, and thighs hardly swing behind the back. */
  private knees(): void {
    const p = this.p, at = (i: number, c: number) => p[i * 3 + c];
    let rx = at(J.legR, 0) - at(J.legL, 0), ry = at(J.legR, 1) - at(J.legL, 1), rz = at(J.legR, 2) - at(J.legL, 2);
    const ux = at(J.chest, 0) - at(J.hips, 0), uy = at(J.chest, 1) - at(J.hips, 1), uz = at(J.chest, 2) - at(J.hips, 2);
    let fx = uy * rz - uz * ry, fy = uz * rx - ux * rz, fz = ux * ry - uy * rx;
    const l = Math.hypot(fx, fy, fz) || 1;
    fx /= l; fy /= l; fz /= l;
    rx = ry = rz = 0;
    for (const [t, k, f] of LEGS) {
      let s = 0;
      for (let c = 0, F = [fx, fy, fz]; c < 3; c++) s += (at(k, c) - (at(t, c) + at(f, c)) / 2) * F[c];
      if (s < 0) { const m = -s * 0.4; p[k * 3] += fx * m; p[k * 3 + 1] += fy * m; p[k * 3 + 2] += fz * m; for (const q of [t, f]) { p[q * 3] -= fx * m * 0.5; p[q * 3 + 1] -= fy * m * 0.5; p[q * 3 + 2] -= fz * m * 0.5; } }
      const back = -((at(k, 0) - at(t, 0)) * fx + (at(k, 1) - at(t, 1)) * fy + (at(k, 2) - at(t, 2)) * fz) - 6;
      if (back > 0) { const m = back * 0.4; p[k * 3] += fx * m; p[k * 3 + 1] += fy * m; p[k * 3 + 2] += fz * m; }
    }
  }

  private collide(i: number): void {
    const { p, was, tr } = this, o = i * 3, r = THICK[i];
    LO.x = LO.y = LO.z = -r; HI.x = HI.y = HI.z = r;
    A.x = was[o]; A.y = was[o + 1]; A.z = was[o + 2];
    this.touching[i] = 0;
    // Down the first wall it meets, then along the second.
    for (let n = 0; n < 2; n++) {
      B.x = p[o]; B.y = p[o + 1]; B.z = p[o + 2];
      this.world.trace(A, B, LO, HI, tr);
      if (tr.startSolid) {
        // A hand was inside a wall when it began: draw it towards the trunk until it is free.
        const c = i === J.hips ? J.chest * 3 : 0;
        for (let k = 0; k < 3; k++) p[o + k] = was[o + k] + (this.p[c + k] - was[o + k]) * 0.15;
        this.touching[i] = 1;
        return;
      }
      if (tr.fraction === 1) return;
      this.touching[i] = 1;
      const e = tr.endPos, m = tr.normal, d = (B.x - e.x) * m.x + (B.y - e.y) * m.y + (B.z - e.z) * m.z;
      A.x = e.x; A.y = e.y; A.z = e.z;
      p[o] = B.x - m.x * d; p[o + 1] = B.y - m.y * d; p[o + 2] = B.z - m.z * d;
      if (n === 1) { p[o] = e.x; p[o + 1] = e.y; p[o + 2] = e.z; }
    }
  }
}

const LEGS = [[J.legL, J.kneeL, J.footL], [J.legR, J.kneeR, J.footR]] as const;
const A = vec3(), B = vec3(), LO = vec3(), HI = vec3();
