/**
 * Textures made for this game, for the maps built after de_dust2: corrugated steel in several paints, asphalt, red
 * brick coloured from the CC0 white brick scan in textures/trim, and the surfaces of the neon, temple, moon and polar
 * maps. Writes 1024 x 1024 JPEGs.
 * Run on macOS (uses `sips` to read and write JPEG): node tools/assets/make_textures.mjs [works|neon|temple|moon|polar|office]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../../apps/client/public/assets/textures/', import.meta.url)), TMP = mkdtempSync(join(tmpdir(), 'tex-')), N = 1024;
const clamp = (v) => Math.max(0, Math.min(1, v)), mix = (a, b, t) => a + (b - a) * t, step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Value noise that repeats after `fx` by `fy` cells, with octaves; 0 to 1. */
function noise(u, v, fx, fy, seed, oct = 4) {
  let sum = 0, amp = 0.5, tot = 0;
  for (let k = 0; k < oct; k++, fx *= 2, fy *= 2, amp *= 0.5) {
    const x = u * fx, y = v * fy, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = f * f * (3 - 2 * f), b = g * g * (3 - 2 * g);
    const r = (p, q) => rand(((p % fx) + fx) % fx, ((q % fy) + fy) % fy, seed + k);
    sum += amp * mix(mix(r(i, j), r(i + 1, j), a), mix(r(i, j + 1), r(i + 1, j + 1), a), b); tot += amp;
  }
  return sum / tot;
}
const each = (f) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) f(x / N, y / N, y * N + x, x, y); };

function save(path, px) {
  const s = N * 3, b = Buffer.alloc(54 + s * N), bmp = join(TMP, 'o.bmp');
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(N, 18); b.writeInt32LE(N, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 3; c++) b[54 + (N - 1 - y) * s + x * 3 + 2 - c] = Math.round(clamp(px[(y * N + x) * 3 + c]) * 255);
  writeFileSync(bmp, b);
  mkdirSync(join(OUT, path, '..'), { recursive: true });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', bmp, '--out', join(OUT, path)], { stdio: 'ignore' });
}
function open(path) {
  const bmp = join(TMP, 'i.bmp');
  execFileSync('sips', ['-s', 'format', 'bmp', '-z', String(N), String(N), join(OUT, path), '--out', bmp], { stdio: 'ignore' });
  const b = readFileSync(bmp), o = b.readUInt32LE(10), h = b.readInt32LE(22), n = b.readUInt16LE(28) / 8, s = (N * n + 3) & ~3, px = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 3; c++) px[(y * N + x) * 3 + c] = b[o + (h > 0 ? N - 1 - y : y) * s + x * n + 2 - c] / 255;
  return px;
}
/** OpenGL normal map of a height field; `k` is the height of 1.0 in texels. */
function normals(h, k) {
  const px = new Float32Array(N * N * 3), at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  each((u, v, i, x, y) => { const dx = (at(x - 1, y) - at(x + 1, y)) * k / 2, dy = (at(x, y + 1) - at(x, y - 1)) * k / 2, l = Math.hypot(dx, dy, 1); px[i * 3] = dx / l / 2 + 0.5; px[i * 3 + 1] = dy / l / 2 + 0.5; px[i * 3 + 2] = 1 / l / 2 + 0.5; });
  return px;
}
const only = process.argv.slice(2), want = (set) => !only.length || only.includes(set);
const put = (px, i, a, b, c) => { px[i * 3] = a; px[i * 3 + 1] = b; px[i * 3 + 2] = c; };

// ---- corrugated steel: sixteen ribs a repeat, rust that eats the paint and runs down from it
if (want('works')) {
  const h = new Float32Array(N * N), rust = new Float32Array(N * N), arm = new Float32Array(N * N * 3);
  each((u, v, i) => {
    const p = (u * 16) % 1, rib = step(0.08, 0.24, p) - step(0.58, 0.74, p), seam = Math.abs(((v * 2) % 1) - 0.5) > 0.494 ? 1 : 0;
    const spot = noise(u, v, 7, 7, 11, 5), run = noise(u, v, 90, 4, 23, 3), foot = step(0.72, 1, v) * 0.1;
    rust[i] = clamp(step(0.65, 0.74, spot + foot) + step(0.6, 0.8, run) * step(0.5, 0.7, spot + foot) * 0.7 + seam * 0.5);
    h[i] = rib + rust[i] * 0.03 * noise(u, v, 200, 200, 5, 2) - seam * 0.3;
    put(arm, i, mix(0.62, 1, rib) * (1 - seam * 0.4), mix(0.48, 0.92, rust[i]) + noise(u, v, 40, 40, 3, 3) * 0.12, 0);
  });
  save('corrugated/nor.jpg', normals(h, 9));
  save('corrugated/arm.jpg', arm);
  const paints = { diff: [0.5, 0.52, 0.52], blue: [0.13, 0.27, 0.42], red: [0.5, 0.16, 0.11], green: [0.2, 0.34, 0.25] };
  for (const [name, c] of Object.entries(paints)) {
    const px = new Float32Array(N * N * 3);
    each((u, v, i) => {
      const wear = 0.8 + 0.36 * noise(u, v, 5, 5, 41, 5), dirt = 1 - 0.3 * noise(u, v, 60, 3, 77, 3), r = rust[i], t = noise(u, v, 60, 60, 9, 4), old = [mix(0.2, 0.46, t), mix(0.1, 0.23, t), mix(0.06, 0.11, t)];
      const fade = 0.1 * noise(u, v, 9, 9, 55, 4);
      put(px, i, ...c.map((k, q) => mix((k + fade) * wear * dirt, old[q], r)));
    });
    save(`corrugated/${name}.jpg`, px);
  }
}

// ---- asphalt: stones in tar, with cracks and patches
if (want('works')) {
  const h = new Float32Array(N * N), px = new Float32Array(N * N * 3), arm = new Float32Array(N * N * 3);
  each((u, v, i) => {
    const grain = noise(u, v, 256, 256, 1, 2), stone = step(0.5, 0.8, noise(u, v, 340, 340, 8, 2)), patch = noise(u, v, 4, 4, 15, 5);
    const w = noise(u, v, 6, 6, 31, 5), crack = (1 - step(0, 0.007, Math.abs(w - 0.5))) * step(0.42, 0.55, noise(u, v, 3, 3, 62, 3));
    h[i] = grain * 0.5 + stone * 0.5 - crack * 1.8;
    const g = (0.27 + grain * 0.07 + stone * 0.07) * mix(0.82, 1.16, patch) * (1 - crack * 0.72);
    put(px, i, g * 1.03, g, g * 0.96);
    put(arm, i, 1 - crack * 0.6, 0.86 + stone * 0.08 - step(0.6, 0.8, patch) * 0.14, 0);
  });
  save('asphalt/diff.jpg', px); save('asphalt/nor.jpg', normals(h, 2.4)); save('asphalt/arm.jpg', arm);
}

// ---- red brick: the scan's own shapes and shading, new colours for brick and mortar, some soot
if (want('works')) {
  const src = open('trim/diff.jpg'), px = new Float32Array(N * N * 3), lum = new Float32Array(N * N), sat = new Float32Array(N * N);
  each((u, v, i) => { const [r, g, b] = [src[i * 3], src[i * 3 + 1], src[i * 3 + 2]]; lum[i] = (r + g + b) / 3; sat[i] = (r - b) / (r + 0.02); });
  const blur = (a, R) => { let s = a; for (const [dx, dy] of [[1, 0], [0, 1]]) { const o = new Float32Array(N * N); each((u, v, i, x, y) => { let t = 0; for (let k = -R; k <= R; k++) t += s[((y + dy * k + N) % N) * N + ((x + dx * k + N) % N)]; o[i] = t / (2 * R + 1); }); s = o; } return s; };
  const soft = blur(sat, 2), wide = blur(lum, 14), avg = blur(sat, 60);
  each((u, v, i) => {
    const mortar = step(0.02, 0.11, soft[i] - avg[i]), tone = noise(u, v, 5, 12, 19, 3), soot = noise(u, v, 4, 3, 88, 5), l = clamp(0.5 + (lum[i] - 0.68) * 1.25), detail = 0.62 + 0.76 * l + (lum[i] - wide[i]) * 0.5;
    const brick = [mix(0.4, 0.55, tone), mix(0.255, 0.34, tone), mix(0.205, 0.27, tone)], joint = [0.47, 0.43, 0.38], k = detail * mix(0.68, 1.08, soot);
    put(px, i, ...brick.map((c, q) => mix(c, joint[q], mortar) * k));
  });
  save('brick/diff.jpg', px);
}

/** One set from a function of place: colour, height, roughness and shade at each texel. `k` is the depth of the relief. */
function surface(name, k, f) {
  const px = new Float32Array(N * N * 3), h = new Float32Array(N * N), arm = new Float32Array(N * N * 3);
  each((u, v, i, x, y) => { const s = f(u, v, x, y); put(px, i, ...s.c); h[i] = s.h; put(arm, i, s.ao ?? 1, s.r, 0); });
  save(`${name}/diff.jpg`, px); save(`${name}/nor.jpg`, normals(h, k)); save(`${name}/arm.jpg`, arm);
}
const grey = (g, t = [1, 1, 1]) => t.map((c) => c * g);
const blend = (a, b, t) => a.map((c, i) => mix(c, b[i], t));
/** Blocks in rows, every other row moved by half a block: distance to the joint (0 to 0.5 of a row) and a number for the block. */
function blocks(u, v, nx, ny, seed, shift = 0.5) {
  const row = Math.floor(v * ny), x = u * nx + (row % 2) * shift, col = Math.floor(x), fx = x - col, fy = v * ny - row, ar = ny / nx;
  return { d: Math.min(Math.min(fx, 1 - fx) * ar, Math.min(fy, 1 - fy)), id: rand(((col % nx) + nx) % nx, row, seed), fx, fy, col: ((col % nx) + nx) % nx, row };
}

if (want('neon')) {
  // ---- street after rain: dark tar, and puddles that are smooth and flat
  surface('street', 2.2, (u, v) => {
    const grain = noise(u, v, 256, 256, 1, 2), stone = step(0.5, 0.8, noise(u, v, 300, 300, 8, 2)), low = noise(u, v, 5, 5, 71, 5), pool = step(0.52, 0.6, low), damp = step(0.4, 0.56, low);
    const w = noise(u, v, 6, 6, 31, 5), crack = (1 - step(0, 0.006, Math.abs(w - 0.5))) * step(0.42, 0.55, noise(u, v, 3, 3, 62, 3)) * (1 - pool), g = (0.25 + grain * 0.07 + stone * 0.08) * mix(1, 0.62, damp) * (1 - crack * 0.6);
    return { c: [g * 0.94, g * 0.98, g * 1.08], h: (grain * 0.5 + stone * 0.5) * (1 - pool) - crack * 1.4 + pool * 0.3, r: mix(mix(0.72, 0.38, damp), 0.07, pool), ao: 1 - crack * 0.5 };
  });
  // ---- glazed wall tiles, some of them newer, with grime in the joints
  surface('tile', 3, (u, v) => {
    const b = blocks(u, v, 8, 16, 5), joint = 1 - step(0.03, 0.07, b.d), grime = noise(u, v, 6, 4, 14, 5), run = noise(u, v, 70, 3, 33, 3), odd = b.id > 0.93 ? 0.22 : 0;
    const c = blend([0.2 + odd, 0.27 + odd, 0.33 + odd], [0.27, 0.35, 0.4], b.id), dirt = 1 - 0.5 * step(0.5, 0.75, grime) - 0.28 * step(0.55, 0.8, run);
    return { c: blend(c.map((q) => q * dirt), [0.1, 0.1, 0.11], joint), h: step(0.02, 0.09, b.d) + b.id * 0.12, r: mix(0.2 + 0.4 * step(0.45, 0.8, grime), 0.9, joint), ao: 1 - joint * 0.5 };
  });
  // ---- rolling shutters: slats, with letters-that-are-none sprayed across
  surface('shutter', 7, (u, v) => {
    const p = (v * 26) % 1, slat = Math.sin(p * Math.PI), edge = 1 - step(0, 0.012, Math.min(u, 1 - u)), wear = noise(u, v, 6, 5, 41, 5), rust = step(0.62, 0.74, noise(u, v, 9, 9, 12, 5));
    let c = grey(0.36 * mix(0.75, 1.1, wear), [0.92, 1, 1.08]);
    // Two fat ribbons that wander over the lower half.
    for (const [seed, col, at] of [[3, [0.72, 0.12, 0.42], 0.52], [9, [0.08, 0.5, 0.6], 0.68]]) {
      const y = at + (noise(u, 0.5, 5, 1, seed, 2) - 0.5) * 0.42, d = Math.abs(v - y), on = 1 - step(0.055, 0.062, d), rim = (1 - step(0.066, 0.072, d)) * (1 - on);
      c = blend(blend(c, [0.03, 0.03, 0.04], rim * 0.9), col.map((q) => q * (0.7 + 0.5 * noise(u, v, 40, 40, seed, 2))), on * 0.88);
    }
    c = blend(c.map((q) => q * (0.62 + 0.38 * slat)), [0.26, 0.15, 0.09], rust * 0.8);
    return { c: c.map((q) => q * (1 - edge * 0.7)), h: slat - edge, r: 0.42 + rust * 0.4, ao: 0.6 + 0.4 * slat };
  });
  // ---- steel flight cases
  surface('box', 5, (u, v) => {
    const e = Math.min(u, 1 - u, v, 1 - v), rim = 1 - step(0.07, 0.078, e), rib = step(0.3, 0.4, Math.abs(((u * 6) % 1) - 0.5) * 2) * (1 - rim), scratch = step(0.7, 0.78, noise(u, v, 120, 12, 7, 3)), corner = Math.min(u, 1 - u) < 0.16 && Math.min(v, 1 - v) < 0.16 ? 1 : 0;
    const g = mix(0.15, 0.4, Math.max(rim, corner)) + scratch * 0.08;
    return { c: grey(g, [0.95, 1, 1.12]), h: rim + corner * 0.4 + rib * 0.25, r: mix(0.5, 0.3, rim) + 0.15 * noise(u, v, 20, 20, 2, 3), ao: 1 - (1 - step(0.078, 0.1, e)) * (1 - rim) * 0.5 };
  });
}

if (want('temple')) {
  const moss = (u, v, s) => { const t = noise(u, v, 90, 90, s, 3); return [mix(0.12, 0.3, t), mix(0.2, 0.41, t), mix(0.06, 0.13, t)]; };
  // ---- great stone blocks, worn round, moss on the ledges and in the joints
  surface('ruin', 9, (u, v) => {
    const wob = (noise(u, v, 12, 12, 3, 3) - 0.5) * 0.035, b = blocks(u + wob, v + wob, 3, 5, 17), rough = noise(u, v, 24, 24, 6, 5), joint = 1 - step(0.015, 0.06, b.d + (rough - 0.5) * 0.04), pit = step(0.62, 0.75, noise(u, v, 50, 50, 28, 3));
    const g = mix(0.4, 0.55, b.id) * (0.7 + 0.5 * rough) * (1 - pit * 0.25), m = clamp(step(0.5, 0.64, noise(u, v, 5, 5, 44, 5) + joint * 0.14 + (1 - b.fy) * 0.05));
    return { c: blend(blend([g, g * 0.97, g * 0.86], [0.13, 0.13, 0.1], joint * 0.8), moss(u, v, 51), m * 0.9), h: step(0, 0.12, b.d) * (0.8 + b.id * 0.25) + rough * 0.3 - pit * 0.08 + m * 0.1, r: 0.9, ao: 1 - joint * 0.55 };
  });
  // ---- carved blocks: square spirals and steps cut into the stone
  const SPIRAL = ['11111111', '10000001', '10111101', '10100101', '10110101', '10000101', '11111101', '00000001'], STEPS = ['00011000', '00111100', '01111110', '11100111', '11000011', '10011001', '00111100', '01111110'];
  const carved = (u, v, n) => { const x = u * n, y = v * n, i = Math.floor(x), j = Math.floor(y), a = ((x - i) * 1.16 - 0.08) * 8, b = ((y - j) * 1.16 - 0.08) * 8; if (a < 0 || b < 0 || a >= 8 || b >= 8) return { cut: 0, edge: 1 }; const t = (i + j) % 2 ? STEPS : SPIRAL; return { cut: +t[Math.floor(b)][Math.floor(i % 2 ? 7.999 - a : a)], edge: 0 }; };
  surface('glyph', 8, (u, v) => {
    const band = v > 0.25 && v < 0.75, k = band ? carved(u, (v - 0.25) , 4) : { cut: 0, edge: 0 }, b = blocks(u, v, 4, 4, 9, 0), rough = noise(u, v, 30, 30, 6, 5), joint = 1 - step(0.012, 0.045, b.d), rail = Math.abs(v - 0.25) < 0.012 || Math.abs(v - 0.75) < 0.012 ? 1 : 0;
    const g = mix(0.46, 0.57, b.id) * (0.72 + 0.45 * rough) * (1 - k.cut * 0.42), m = step(0.56, 0.68, noise(u, v, 6, 6, 91, 5) + k.cut * 0.06 + joint * 0.08);
    return { c: blend([g, g * 0.95, g * 0.8], moss(u, v, 13), m * 0.85), h: 1 - k.cut * 0.7 - joint * 0.6 + rail * 0.5 + rough * 0.25, r: 0.88, ao: 1 - k.cut * 0.4 - joint * 0.4 };
  });
  // ---- paving with grass between the stones
  surface('flag', 6, (u, v) => {
    const wob = (noise(u, v, 9, 9, 8, 3) - 0.5) * 0.06, b = blocks(u + wob, v - wob, 5, 5, 23, 0.37), rough = noise(u, v, 40, 40, 6, 4), gap = 1 - step(0.03, 0.1, b.d + (rough - 0.5) * 0.06), g = mix(0.4, 0.56, b.id) * (0.75 + 0.42 * rough), m = clamp(gap + step(0.6, 0.7, noise(u, v, 6, 6, 37, 5)) * 0.8);
    return { c: blend([g, g * 0.96, g * 0.84], moss(u, v, 61), m), h: step(0.02, 0.14, b.d) + b.id * 0.2 + rough * 0.18 + gap * 0.25 * noise(u, v, 160, 160, 3, 2), r: 0.86, ao: 1 - gap * 0.35 };
  });
  // ---- forest floor: grass, earth and fallen leaves
  surface('jungle', 5, (u, v) => {
    const t = noise(u, v, 130, 130, 4, 3), earth = step(0.5, 0.64, noise(u, v, 5, 5, 26, 5)), blade = noise(u, v, 340, 90, 19, 2), leaf = step(0.77, 0.8, noise(u, v, 46, 46, 72, 2)), hue = noise(u, v, 11, 11, 83, 3);
    const green = [mix(0.12, 0.27, t) + hue * 0.08, mix(0.21, 0.42, t), mix(0.05, 0.13, t)], soil = [mix(0.21, 0.33, t), mix(0.16, 0.25, t), mix(0.1, 0.16, t)];
    return { c: blend(blend(green.map((q) => q * (0.7 + 0.6 * blade)), soil, earth * 0.85), hue > 0.5 ? [0.46, 0.33, 0.1] : [0.34, 0.2, 0.09], leaf * 0.8), h: t * 0.5 + blade * 0.5 * (1 - earth) + leaf * 0.3, r: 0.94, ao: 0.75 + 0.25 * t };
  });
}

if (want('moon')) {
  // ---- hull panels: large plates of several sizes, screws, hatches with a coloured edge
  surface('panel', 5, (u, v) => {
    const big = blocks(u, v, 2, 4, 3), door = big.row === 1 && big.col === 0, grille = big.row === 3 && big.col === 1, split = big.id > 0.55, s = split ? blocks(u, v, 4, 4, 8, 1) : big, d = Math.min(big.d, split ? s.d : 1), seam = 1 - step(0.008, 0.02, d), sx = Math.abs(big.fx - 0.5), sy = Math.abs(big.fy - 0.5), bolt = Math.hypot((sx - 0.46) * 2, sy - 0.4) < 0.022 ? 1 : 0;
    const hatch = (door || grille) && sx < 0.24 && sy < 0.3, rim = (door || grille) && !hatch && sx < 0.262 && sy < 0.344, vent = hatch && grille ? step(0.3, 0.6, Math.abs(((big.fy * 14) % 1) - 0.5) * 2) : 0, dust = noise(u, v, 5, 3, 21, 5), scuff = step(0.68, 0.78, noise(u, v, 26, 90, 15, 3));
    let c = grey(mix(0.66, 0.78, s.id) * (0.88 + 0.16 * dust) - scuff * 0.08, [0.98, 1, 1.03]);
    if (hatch) c = grey(0.42 - vent * 0.24, [0.95, 1, 1.05]); if (rim) c = [0.82, 0.36, 0.08];
    return { c: blend(c, [0.13, 0.14, 0.16], Math.max(seam, bolt * 0.8)), h: 1 - seam - bolt * 0.4 - (hatch ? 0.35 + vent * 0.4 : 0) + (rim ? 0.25 : 0), r: 0.42 + 0.25 * dust, ao: 1 - seam * 0.6 };
  });
  // ---- deck: hexagonal plates with a raised rim
  surface('deck', 5, (u, v) => {
    const nx = 7, ny = 4, near = (ox, oy) => { const x = u * nx - ox, y = v * ny - oy, i = Math.round(x), j = Math.round(y), px = Math.abs(x - i), py = Math.abs(y - j) * 1.732; return { e: Math.max(px, px * 0.5 + py * 0.866), id: rand(((i % nx) + nx) % nx, ((j % ny) + ny) % ny, ox ? 5 : 6) }; };
    const a = near(0, 0), b = near(0.5, 0.5), h = a.e < b.e ? a : b, gap = clamp(1 - Math.abs(a.e - b.e) / 0.05), wear = noise(u, v, 7, 7, 18, 5), dot = Math.hypot(((u * 48) % 1) - 0.5, ((v * 48) % 1) - 0.5) < 0.24 ? 1 : 0, lit = h.id > 0.9;
    const g = mix(0.2, 0.31, h.id) * (0.8 + 0.4 * wear) + dot * 0.035;
    return { c: blend(lit ? [0.62, 0.3, 0.09] : grey(g, [0.96, 1, 1.08]), [0.06, 0.065, 0.075], gap), h: 1 - gap + dot * 0.16, r: 0.38 + 0.35 * wear, ao: 1 - gap * 0.5 };
  });
  // ---- moon dust: powder with small craters and pebbles
  const pits = Array.from({ length: 46 }, (_, i) => ({ x: rand(i, 1, 7), y: rand(i, 2, 7), r: 0.012 + 0.07 * rand(i, 3, 7) ** 3 }));
  surface('regolith', 26, (u, v) => {
    let h = noise(u, v, 5, 5, 2, 6) * 0.9 + noise(u, v, 150, 150, 9, 3) * 0.1, floor = 0;
    for (const p of pits) { const dx = Math.abs(u - p.x), dy = Math.abs(v - p.y), d = Math.hypot(Math.min(dx, 1 - dx), Math.min(dy, 1 - dy)) / p.r; if (d < 1.7) { h += (d < 1 ? (d * d - 0.75) : 0.25 * (1.7 - d) / 0.7) * p.r * 5; if (d < 1) floor = Math.max(floor, 1 - d); } }
    const t = noise(u, v, 60, 60, 13, 4), stone = step(0.74, 0.78, noise(u, v, 70, 70, 34, 2)), g = 0.37 + 0.13 * noise(u, v, 6, 6, 55, 5) + (t - 0.5) * 0.12 - floor * 0.06 + stone * 0.08;
    return { c: grey(g, [1.02, 1, 0.97]), h: h + stone * 0.05, r: 0.95, ao: 1 - floor * 0.2 };
  });
  // ---- equipment cases
  surface('case', 6, (u, v) => {
    const e = Math.min(u, 1 - u, v, 1 - v), rim = 1 - step(0.085, 0.095, e), band = Math.abs(v - 0.5) < 0.07 && !rim ? 1 : 0, latch = band && Math.abs(Math.abs(u - 0.5) - 0.2) < 0.045 ? 1 : 0, groove = !rim && !band && Math.abs(((v * 9) % 1) - 0.5) < 0.12 ? 1 : 0, wear = noise(u, v, 14, 14, 5, 5);
    const c = latch ? grey(0.2) : band ? [0.8, 0.35, 0.07] : rim ? grey(0.3, [0.95, 1, 1.08]) : grey(0.7);
    return { c: c.map((q) => q * (0.78 + 0.32 * wear) * (1 - groove * 0.25)), h: (rim ? 1 : 0.55) - groove * 0.25 + band * 0.18 + latch * 0.3, r: 0.45 + 0.2 * wear, ao: rim ? 1 : 0.88 + 0.12 * step(0.095, 0.15, e) };
  });
}

if (want('office')) {
  // ---- wall paint: nearly even, with the skin a roller leaves
  surface('paint', 1.1, (u, v) => { const skin = noise(u, v, 150, 150, 3, 3), g = 0.9 + 0.025 * noise(u, v, 5, 5, 8, 4) + (skin - 0.5) * 0.02; return { c: grey(g), h: skin, r: 0.62 + 0.1 * noise(u, v, 30, 30, 4, 3) }; });
  // ---- polished ivory marble in large slabs, thin joints
  surface('marble', 1.2, (u, v) => {
    const b = blocks(u, v, 2, 2, 5, 0), joint = 1 - step(0.0012, 0.0032, b.d), ou = u + 0.04 * noise(u, v, 4, 4, 12, 4), ov = v + 0.04 * noise(u, v, 4, 4, 19, 4), cloud = noise(ou, ov, 5, 5, 31, 6);
    const vein = (s, k) => (1 - step(0, k, Math.abs(noise(ou, ov, 4, 4, s, 6) - 0.5))) * step(0.35, 0.65, noise(u, v, 5, 5, s + 9, 3));
    // The grain hides the coarse steps of compressed colours.
    const g = 0.79 + 0.06 * (cloud - 0.5) + (b.id - 0.5) * 0.025 + (rand(Math.floor(u * N), Math.floor(v * N), 3) - 0.5) * 0.045, c = [g * 1.02, g * 0.985, g * 0.925], a = clamp(vein(41, 0.018) * 0.16 + vein(67, 0.05) * 0.1);
    return { c: blend(blend(c, [0.66, 0.6, 0.52], a), [0.62, 0.57, 0.5], joint * 0.55), h: 1 - joint, r: mix(0.3, 0.24, cloud) + joint * 0.4, ao: 1 - joint * 0.3 };
  });
  // ---- carpet tiles: squares of dark lines, every other one turned
  surface('carpet', 3, (u, v) => {
    const i = Math.floor(u * 4), j = Math.floor(v * 4), turn = (i + j) % 2, a = turn ? u : v, b = turn ? v : u, id = rand(i, j, 7), line = (a * 4 * 13) % 1, row = Math.floor(a * 4 * 13), dash = noise(u, v, turn ? 260 : 60, turn ? 60 : 260, 5 + row % 3, 2);
    const dark = step(0.5, 0.62, Math.abs(line - 0.5) * 2 + (dash - 0.5) * 0.35) * (row % 4 === 1 ? 0.35 : 1), yarn = noise(u, v, 330, 330, 9, 2), fx = (u * 4) % 1, fy = (v * 4) % 1, seam = 1 - step(0.004, 0.012, Math.min(fx, 1 - fx, fy, 1 - fy)), k = (0.86 + 0.22 * id) * (0.8 + 0.4 * yarn);
    return { c: blend([0.55 * k, 0.485 * k, 0.43 * k], [0.24 * k, 0.21 * k, 0.2 * k], clamp(dark * 0.85 + seam * 0.4)), h: yarn * 0.6 + (1 - dark) * 0.5 - seam * 0.4, r: 0.96, ao: 1 - dark * 0.15 };
  });
  /** Veneer boards along v, `n` of them. */
  const boards = (name, n, light, dark, gloss, k) => surface(name, k, (u, v) => {
    const x = u * n, i = Math.floor(x), f = x - i, id = rand(i, 3, 11), gap = 1 - step(0.008, 0.022, Math.min(f, 1 - f)), w = v + id, warp = 0.05 * noise(u, w, 3, 2, 21 + i, 3), grain = noise(u + warp, w, 96, 3, 40 + i, 4), fine = noise(u, w, 380, 10, 9, 2), ring = 0.5 + 0.5 * Math.sin((noise(u + warp, w, 6, 2, 60 + i, 3) * 9 + f * 2) * 6.283);
    const t = clamp(0.5 * grain + 0.28 * ring + 0.22 * fine + (id - 0.5) * 0.35);
    return { c: blend(blend(light, dark, t), [0.1, 0.07, 0.05], gap * 0.85), h: 1 - gap + fine * 0.05, r: gloss + 0.12 * fine, ao: 1 - gap * 0.45 };
  });
  boards('slatwood', 5, [0.63, 0.47, 0.34], [0.5, 0.36, 0.25], 0.5, 4);
  boards('teak', 6, [0.6, 0.35, 0.18], [0.28, 0.14, 0.07], 0.34, 4);
  // ---- terrazzo: grey cement with small chips
  surface('terrazzo', 1, (u, v) => { const n = 46, x = u * n, y = v * n; let near = 9, id = 0; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const i = Math.floor(x) + a, j = Math.floor(y) + b, p = ((i % n) + n) % n, q = ((j % n) + n) % n, d = Math.hypot(x - i - rand(p, q, 1), y - j - rand(p, q, 2)) / (0.2 + 0.36 * rand(p, q, 3)); if (d < near) { near = d; id = rand(p, q, 4); } } const chip = 1 - step(0.75, 0.95, near), g = 0.69 + 0.07 * noise(u, v, 60, 60, 8, 3); return { c: blend(grey(g, [1, 0.985, 0.96]), id < 0.45 ? grey(0.5) : id < 0.8 ? [0.8, 0.78, 0.74] : [0.55, 0.46, 0.38], chip * 0.75), h: 1, r: 0.5 }; });
}

if (want('polar')) {
  // ---- wind-blown snow
  surface('snow', 9, (u, v) => {
    const drift = noise(u, v, 4, 7, 3, 5), bend = noise(u, v, 4, 4, 9, 3) * 0.5, wave = 0.5 + 0.5 * Math.sin((v * 22 + bend * 9) * Math.PI * 2), grain = noise(u, v, 280, 280, 5, 2), h = drift * 1.3 + wave * 0.16 * step(0.4, 0.7, drift) + grain * 0.07, g = 0.8 + 0.11 * drift + grain * 0.05;
    return { c: [g * 0.955, g * 0.985, g * 1.03], h, r: 0.62 + 0.2 * grain, ao: 0.92 + 0.08 * drift };
  });
  // ---- a road under trodden snow, ice where it melted
  surface('iceroad', 5, (u, v) => {
    const cover = noise(u, v, 6, 6, 44, 6), white = step(0.43, 0.56, cover), ice = step(0.55, 0.66, noise(u, v, 4, 4, 17, 5)) * (1 - white), grain = noise(u, v, 240, 240, 5, 2), tread = noise(u, v, 60, 60, 25, 3), tar = 0.23 + grain * 0.08;
    return { c: blend(blend([tar, tar * 1.02, tar * 1.08], [0.4, 0.5, 0.58], ice * 0.7), grey(0.72 + tread * 0.16, [0.96, 0.99, 1.03]), white), h: white * (0.7 + tread * 0.5) + grain * 0.2 * (1 - ice), r: mix(mix(0.85, 0.12, ice), 0.75, white) };
  });
  // ---- red brick with frost and blown snow
  {
    const src = open('brick/diff.jpg');
    const px = new Float32Array(N * N * 3);
    each((u, v, i) => { const f = clamp(step(0.46, 0.68, noise(u, v, 6, 5, 27, 6)) * 0.75 + 0.1), l = (src[i * 3] + src[i * 3 + 1] + src[i * 3 + 2]) / 3; put(px, i, ...blend([src[i * 3] * 0.86, src[i * 3 + 1] * 0.9, src[i * 3 + 2] * 1.02], grey(0.62 + l * 0.4, [0.96, 1, 1.05]), f)); });
    save('brick/frost.jpg', px);
  }
  // ---- blue ice with white veins
  surface('ice', 4, (u, v) => {
    const w = noise(u, v, 5, 5, 3, 5), x = noise(u, v, 7, 7, 40, 5), vein = Math.max(1 - step(0, 0.02, Math.abs(w - 0.5)), (1 - step(0, 0.012, Math.abs(x - 0.5))) * 0.7), deep = noise(u, v, 3, 3, 12, 5), rime = step(0.6, 0.75, noise(u, v, 16, 16, 60, 5));
    return { c: blend(blend([0.3, 0.52, 0.64], [0.52, 0.72, 0.8], deep), [0.88, 0.94, 0.97], clamp(vein * 0.7 + rime * 0.7)), h: deep + rime * 0.3 - vein * 0.2, r: 0.12 + rime * 0.55 + vein * 0.2 };
  });
}
