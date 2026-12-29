/**
 * Block compression (BC1 and BC3), the formats every desktop graphics card reads directly: a texture takes an eighth
 * or a quarter of the memory it needs as plain RGBA, and is faster to sample. Runs in a worker.
 */
export type TexKind = 'color' | 'data' | 'normal';

/** One mip level of RGBA texels (sides a multiple of 4 or below 4) as BC1, or as BC3 with `alpha`. */
export function encode(px: Uint8Array | Uint8ClampedArray, w: number, h: number, alpha: boolean): Uint8Array {
  const bw = Math.max(1, Math.ceil(w / 4)), bh = Math.max(1, Math.ceil(h / 4)), step = alpha ? 16 : 8;
  const out = new Uint8Array(bw * bh * step), b = new Uint8Array(64);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const s = (Math.min(h - 1, y * 4 + j) * w + Math.min(w - 1, x * 4 + i)) * 4, d = (j * 4 + i) * 4;
      b[d] = px[s]; b[d + 1] = px[s + 1]; b[d + 2] = px[s + 2]; b[d + 3] = px[s + 3];
    }
    const at = (y * bw + x) * step;
    if (alpha) alphaBlock(b, out, at);
    colorBlock(b, out, at + step - 8);
  }
  return out;
}

const to565 = (r: number, g: number, b: number) => (Math.max(0, Math.min(31, Math.round((r * 31) / 255))) << 11) | (Math.max(0, Math.min(63, Math.round((g * 63) / 255))) << 5) | Math.max(0, Math.min(31, Math.round((b * 31) / 255)));
const pal = new Float64Array(12);
function palette(c0: number, c1: number): void {
  const un = (c: number, o: number) => { pal[o] = ((c >> 11) * 255) / 31; pal[o + 1] = (((c >> 5) & 63) * 255) / 63; pal[o + 2] = ((c & 31) * 255) / 31; };
  un(c0, 0); un(c1, 3);
  for (let k = 0; k < 3; k++) { pal[6 + k] = (2 * pal[k] + pal[3 + k]) / 3; pal[9 + k] = (pal[k] + 2 * pal[3 + k]) / 3; }
}
const pick = new Uint8Array(16), bestPick = new Uint8Array(16);
/** Nearest palette entry for each texel; returns the squared error. */
function match(b: Uint8Array): number {
  let err = 0;
  for (let i = 0; i < 16; i++) {
    let m = Infinity;
    for (let k = 0; k < 4; k++) {
      const r = b[i * 4] - pal[k * 3], g = b[i * 4 + 1] - pal[k * 3 + 1], l = b[i * 4 + 2] - pal[k * 3 + 2], e = r * r + g * g + l * l;
      if (e < m) { m = e; pick[i] = k; }
    }
    err += m;
  }
  return err;
}
const SHARE = [1, 0, 2 / 3, 1 / 3];

function colorBlock(b: Uint8Array, out: Uint8Array, at: number): void {
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < 64; i += 4) { mr += b[i]; mg += b[i + 1]; mb += b[i + 2]; }
  mr /= 16; mg /= 16; mb /= 16;
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (let i = 0; i < 64; i += 4) { const r = b[i] - mr, g = b[i + 1] - mg, l = b[i + 2] - mb; rr += r * r; rg += r * g; rb += r * l; gg += g * g; gb += g * l; bb += l * l; }
  // Main direction of the colours in the block: a few rounds of power iteration.
  let x = rr + rg + rb, y = rg + gg + gb, z = rb + gb + bb;
  if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-6) { x = rr; y = gg; z = bb; }
  for (let k = 0; k < 4; k++) {
    const u = rr * x + rg * y + rb * z, v = rg * x + gg * y + gb * z, w = rb * x + gb * y + bb * z, l = Math.max(Math.abs(u), Math.abs(v), Math.abs(w)) || 1;
    x = u / l; y = v / l; z = w / l;
  }
  const l = Math.hypot(x, y, z) || 1;
  x /= l; y /= l; z /= l;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 64; i += 4) { const t = (b[i] - mr) * x + (b[i + 1] - mg) * y + (b[i + 2] - mb) * z; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  let c0 = to565(mr + x * hi, mg + y * hi, mb + z * hi), c1 = to565(mr + x * lo, mg + y * lo, mb + z * lo), b0 = c0, b1 = c1, best = Infinity;
  for (let round = 0; round < 3; round++) {
    palette(c0, c1);
    const e = match(b);
    if (e >= best) break;
    best = e; b0 = c0; b1 = c1; bestPick.set(pick);
    // Best end colours for these choices (least squares), then choose again.
    let aa = 0, ab = 0, cc = 0, r0 = 0, g0 = 0, l0 = 0, r1 = 0, g1 = 0, l1 = 0;
    for (let i = 0; i < 16; i++) {
      const s = SHARE[pick[i]], t = 1 - s, o = i * 4;
      aa += s * s; ab += s * t; cc += t * t;
      r0 += s * b[o]; g0 += s * b[o + 1]; l0 += s * b[o + 2]; r1 += t * b[o]; g1 += t * b[o + 1]; l1 += t * b[o + 2];
    }
    const det = aa * cc - ab * ab;
    if (Math.abs(det) < 1e-6) break;
    c0 = to565((r0 * cc - r1 * ab) / det, (g0 * cc - g1 * ab) / det, (l0 * cc - l1 * ab) / det);
    c1 = to565((r1 * aa - r0 * ab) / det, (g1 * aa - g0 * ab) / det, (l1 * aa - l0 * ab) / det);
  }
  // The larger value must come first: the other order means "three colours and a hole".
  let bits = 0;
  const swap = b0 < b1, flat = b0 === b1;
  for (let i = 15; i >= 0; i--) bits = (bits << 2) | (flat ? 0 : swap ? bestPick[i] ^ 1 : bestPick[i]);
  if (swap) { const t = b0; b0 = b1; b1 = t; }
  out[at] = b0 & 255; out[at + 1] = b0 >> 8; out[at + 2] = b1 & 255; out[at + 3] = b1 >> 8;
  out[at + 4] = bits & 255; out[at + 5] = (bits >> 8) & 255; out[at + 6] = (bits >> 16) & 255; out[at + 7] = bits >>> 24;
}

function alphaBlock(b: Uint8Array, out: Uint8Array, at: number): void {
  let lo = 255, hi = 0;
  for (let i = 3; i < 64; i += 4) { lo = Math.min(lo, b[i]); hi = Math.max(hi, b[i]); }
  out[at] = hi; out[at + 1] = lo;
  if (hi === lo) { out.fill(0, at + 2, at + 8); return; }
  let acc = 0, n = 0, o = at + 2;
  for (let i = 0; i < 16; i++) {
    const s = Math.round(((hi - b[i * 4 + 3]) * 7) / (hi - lo)); // 0 is hi, 7 is lo
    acc |= (s === 0 ? 0 : s === 7 ? 1 : s + 1) << n;
    n += 3;
    while (n >= 8) { out[o++] = acc & 255; acc >>= 8; n -= 8; }
  }
}

const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const SRGB = Uint8Array.from({ length: 4096 }, (_, i) => { const v = i / 4095; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });

/** Half-size copy. Colours are averaged as light, normals are brought back to full length. */
export function halve(px: Uint8Array | Uint8ClampedArray, w: number, h: number, kind: TexKind): Uint8Array {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x1 = Math.min(w - 1, x * 2 + 1), y1 = Math.min(h - 1, y * 2 + 1), o = (y * W + x) * 4;
    const p = [(y * 2 * w + x * 2) * 4, (y * 2 * w + x1) * 4, (y1 * w + x * 2) * 4, (y1 * w + x1) * 4];
    for (let k = 0; k < 4; k++) {
      const [a, b, c, d] = p;
      out[o + k] = kind === 'color' && k < 3 ? SRGB[Math.round(((LIN[px[a + k]] + LIN[px[b + k]] + LIN[px[c + k]] + LIN[px[d + k]]) / 4) * 4095)] : (px[a + k] + px[b + k] + px[c + k] + px[d + k] + 2) >> 2;
    }
    if (kind === 'normal') {
      const nx = out[o] / 127.5 - 1, ny = out[o + 1] / 127.5 - 1, nz = out[o + 2] / 127.5 - 1, l = Math.hypot(nx, ny, nz) || 1;
      out[o] = Math.round((nx / l + 1) * 127.5); out[o + 1] = Math.round((ny / l + 1) * 127.5); out[o + 2] = Math.round((nz / l + 1) * 127.5);
    }
  }
  return out;
}
