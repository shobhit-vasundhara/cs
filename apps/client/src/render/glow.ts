import * as pc from 'playcanvas';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';
import { type Lightmap, pinUnlit } from './lightmap.ts';

export type RGB = readonly [number, number, number];
/** Pictures on the sheet, four by four. */
export const PIC = { solid: 0, windows: 1, offices: 2, shop: 3, ramen: 4, hotel: 5, arcade: 6, pharmacy: 7, bar: 8, cola: 9, club: 10, lantern: 11, pine: 12, tree: 13, glyph: 14, flame: 15 } as const;

/**
 * Everything that shines by itself or stands beyond the walls: neon signs, lamps, city lights, mountains, trees. One
 * mesh and one picture sheet, so one draw call for a map. What shines on the map also reports its light to the baker.
 */
export class Glow {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];
  private readonly light: Lightmap;
  constructor(light: Lightmap) { this.light = light; }

  /** Corners from the bottom left, against the clock. */
  quad(a: pc.Vec3, b: pc.Vec3, c: pc.Vec3, d: pc.Vec3, pic: number, rgb: RGB, k = 1): void {
    const n = this.pos.length / 3, m = 0.004, u = (pic % 4) / 4 + m, v = (Math.floor(pic / 4) + 1) / 4 - m, s = 0.25 - 2 * m;
    for (const p of [a, b, c, d]) { this.pos.push(p.x, p.y, p.z); this.col.push(rgb[0] * k, rgb[1] * k, rgb[2] * k, 1); }
    // The sheet's first row lies at v = 0.
    this.uv.push(u, v, u + s, v, u + s, v - s, u, v - s);
    this.idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  /** The front of a unit cube under `m`. */
  face(m: pc.Mat4, pic: number, rgb: RGB, k = 1): void { const P = (x: number, y: number) => m.transformPoint(new pc.Vec3(x, y, 0.5)); this.quad(P(-0.5, -0.5), P(0.5, -0.5), P(0.5, 0.5), P(-0.5, 0.5), pic, rgb, k); }
  /** A unit cube under `m`, without its back. */
  box(m: pc.Mat4, rgb: RGB, k = 1): void {
    const P = (x: number, y: number, z: number) => m.transformPoint(new pc.Vec3(x / 2, y / 2, z / 2));
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), PIC.solid, rgb, k); this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), PIC.solid, rgb, k); this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), PIC.solid, rgb, k);
    this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), PIC.solid, rgb, k); this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), PIC.solid, rgb, k);
  }
  /** Round plate on the front of a unit cube under `m`. */
  disc(m: pc.Mat4, rgb: RGB, k = 1, sides = 16): void {
    const P = (i: number, r: number) => m.transformPoint(new pc.Vec3(Math.cos((i / sides) * 2 * Math.PI) * r, Math.sin((i / sides) * 2 * Math.PI) * r, 0.5));
    for (let i = 0; i < sides; i += 2) this.quad(P(0, 0), P(i, 0.5), P(i + 1, 0.5), P(i + 2, 0.5), PIC.solid, rgb, k);
  }
  /** Upright box far away, each side as bright as the sun makes it. */
  block(x: number, y: number, z: number, w: number, h: number, d: number, rgb: RGB, sun: Vec3): void {
    const V = (i: number, j: number, k: number) => new pc.Vec3(x + (i * w) / 2, y + (j * h) / 2, z + (k * d) / 2), l = Math.hypot(sun.x, sun.y, sun.z), s = (q: number) => 0.45 + 0.55 * Math.max(0, q / l);
    this.quad(V(-1, -1, 1), V(1, -1, 1), V(1, 1, 1), V(-1, 1, 1), 0, rgb, s(sun.z)); this.quad(V(1, -1, -1), V(-1, -1, -1), V(-1, 1, -1), V(1, 1, -1), 0, rgb, s(-sun.z));
    this.quad(V(1, -1, 1), V(1, -1, -1), V(1, 1, -1), V(1, 1, 1), 0, rgb, s(sun.x)); this.quad(V(-1, -1, -1), V(-1, -1, 1), V(-1, 1, 1), V(-1, 1, -1), 0, rgb, s(-sun.x)); this.quad(V(-1, 1, 1), V(1, 1, 1), V(1, 1, -1), V(-1, 1, -1), 0, rgb, s(sun.y));
  }
  /** Light that a sign or flame throws on the map around it. */
  lamp(at: pc.Vec3, color: RGB, k = 1): void { this.light.lamps.push({ pos: vec3(at.x, at.y, at.z), color: [color[0] * k, color[1] * k, color[2] * k] }); }

  build(app: pc.AppBase): pc.Entity | null {
    if (!this.idx.length) return null;
    const mesh = new pc.Mesh(app.graphicsDevice), n = this.pos.length / 3, nrm = new Float32Array(n * 3);
    for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
    mesh.setPositions(this.pos); mesh.setNormals(nrm); mesh.setUvs(0, this.uv); mesh.setColors(this.col); mesh.setIndices(new Uint32Array(this.idx));
    mesh.update(pc.PRIMITIVE_TRIANGLES);
    const m = new pc.StandardMaterial(), tex = sheet(app.graphicsDevice);
    m.name = 'glow';
    m.diffuse = m.specular = new pc.Color(0, 0, 0);
    m.emissive = new pc.Color(1, 1, 1);
    m.emissiveMap = tex; m.emissiveVertexColor = true;
    m.opacityMap = tex; m.opacityMapChannel = 'a'; m.alphaTest = 0.5;
    m.useLighting = false; m.useSkybox = false;
    m.cull = pc.CULLFACE_NONE;
    pinUnlit(m);
    m.update();
    const e = new pc.Entity('glow');
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, m)], castShadows: false, receiveShadows: false, isStatic: true });
    return e;
  }
}

let made: pc.Texture | null = null;
/** The picture sheet, painted once. */
function sheet(device: pc.GraphicsDevice): pc.Texture {
  // Freed along with the last map that used it.
  if (made?.device) return made;
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S * 4;
  const g = c.getContext('2d')!;
  let seed = 1;
  const R = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9 | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296; };
  /** `w` by `h` units stretched over the whole tile. */
  const tile = (i: number, w: number, h: number, f: () => void) => { g.save(); g.beginPath(); g.rect((i % 4) * S, Math.floor(i / 4) * S, S, S); g.clip(); g.translate((i % 4) * S, Math.floor(i / 4) * S); g.scale(S / w, S / h); f(); g.restore(); };
  const rect = (f: string, x: number, y: number, w: number, h: number) => { g.fillStyle = f; g.fillRect(x, y, w, h); };
  /** Letters as glass tubes: a wide glow, the colour, a white core. */
  const tube = (text: string, x: number, y: number, size: number, col: string, wide = 1e9, font = '900') => {
    g.font = `${font} ${size}px "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.shadowColor = col; g.shadowBlur = size * 0.45; g.strokeStyle = col; g.lineWidth = size * 0.1; g.strokeText(text, x, y, wide); g.shadowBlur = 0;
    g.fillStyle = '#fff'; g.globalAlpha = 0.88; g.fillText(text, x, y, wide); g.globalAlpha = 1;
  };
  const board = (w: number, h: number, back: string, edge: string) => { rect(back, 0, 0, w, h); g.strokeStyle = edge; g.lineWidth = 5; g.shadowColor = edge; g.shadowBlur = 14; g.strokeRect(9, 9, w - 18, h - 18); g.shadowBlur = 0; };

  tile(PIC.solid, 1, 1, () => rect('#fff', 0, 0, 1, 1));
  tile(PIC.windows, 8, 8, () => { rect('#06070d', 0, 0, 8, 8); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const on = R(); if (on < 0.42) rect(['#ffd89a', '#ffb765', '#9fd8ff', '#ff8fd0', '#fff1cf'][Math.floor(R() * 5)], x + 0.2, y + 0.22, 0.6, 0.52); else rect('#0f1220', x + 0.2, y + 0.22, 0.6, 0.52); } });
  tile(PIC.offices, 6, 10, () => { rect('#05070c', 0, 0, 6, 10); for (let y = 0; y < 10; y++) { const k = R(); if (k < 0.55) { g.globalAlpha = 0.35 + 0.65 * R(); rect(k < 0.3 ? '#8fd4ff' : '#cfe6ff', 0, y + 0.28, 6, 0.42); g.globalAlpha = 1; } for (let x = 0; x < 6; x++) { rect('#05070c', x, y, 0.09, 1); if (R() < 0.3) rect('#05070c', x, y, 1, 1); } } });
  tile(PIC.shop, 128, 128, () => {
    const d = g.createLinearGradient(0, 0, 0, 128); d.addColorStop(0, '#fff0cf'); d.addColorStop(0.55, '#e0a45c'); d.addColorStop(1, '#5a3018'); g.fillStyle = d; g.fillRect(0, 0, 128, 128);
    for (let s = 0; s < 3; s++) { rect('#4a2a18', 0, 38 + s * 28, 128, 4); for (let x = 3; x < 124; x += 6 + R() * 5) rect(['#c5392f', '#e8c84a', '#3b8f8a', '#e7e2d6', '#274a7a', '#7a2f5c'][Math.floor(R() * 6)], x, 38 + s * 28 - 10 - R() * 11, 4 + R() * 3, 21); }
    rect('#1b1216', 62, 0, 4, 128); rect('#1b1216', 0, 0, 128, 5); rect('#1b1216', 0, 0, 5, 128); rect('#1b1216', 123, 0, 5, 128);
  });
  tile(PIC.ramen, 256, 128, () => { board(256, 128, '#2a0710', '#ff3b4e'); tube('ラーメン', 128, 46, 46, '#ff4a3d', 214); tube('RAMEN  24H', 128, 95, 25, '#ffc14a', 210); });
  tile(PIC.hotel, 64, 200, () => { board(64, 200, '#0a0a26', '#4d7dff'); [...'HOTEL'].forEach((l, i) => tube(l, 32, 32 + i * 34, 30, i % 2 ? '#38d8ff' : '#7a6bff')); });
  tile(PIC.arcade, 256, 128, () => { board(256, 128, '#12062a', '#c63bff'); tube('ARCADE', 128, 54, 52, '#ff3bd0', 214); for (let i = 0; i < 9; i++) rect(['#38f0ff', '#ffe14a', '#ff3bd0'][i % 3], 30 + i * 23, 92, 13, 13); });
  tile(PIC.pharmacy, 256, 128, () => { board(256, 128, '#042016', '#2bffa0'); rect('#d8ffee', 44, 27, 24, 74); rect('#d8ffee', 19, 52, 74, 24); tube('薬', 142, 65, 66, '#2bffa0'); tube('24', 212, 65, 42, '#2bffa0'); });
  tile(PIC.bar, 64, 200, () => { board(64, 200, '#26040f', '#ff2f6d'); [...'酒場夜'].forEach((l, i) => tube(l, 32, 42 + i * 57, 44, i === 1 ? '#ffb13b' : '#ff3b78')); });
  tile(PIC.cola, 256, 128, () => { rect('#c3122c', 0, 0, 256, 128); g.strokeStyle = '#fff'; g.lineWidth = 9; g.beginPath(); g.moveTo(-5, 100); g.bezierCurveTo(80, 60, 150, 134, 262, 84); g.stroke(); g.fillStyle = '#fff'; g.font = 'italic 900 58px Georgia, serif'; g.textAlign = 'center'; g.fillText('Nova Cola', 128, 66, 226); });
  tile(PIC.club, 256, 128, () => { board(256, 128, '#04121f', '#20e0ff'); tube('CLUB', 86, 64, 48, '#20e0ff', 120); tube('88', 196, 64, 66, '#ff3bb0'); });
  tile(PIC.lantern, 128, 128, () => { const d = g.createRadialGradient(64, 64, 8, 64, 64, 56); d.addColorStop(0, '#ffe9a8'); d.addColorStop(0.5, '#ff7a35'); d.addColorStop(1, '#b51d18'); g.fillStyle = d; g.beginPath(); g.ellipse(64, 64, 52, 46, 0, 0, 7); g.fill(); g.strokeStyle = 'rgba(90,10,10,.5)'; g.lineWidth = 2; for (let i = -3; i < 4; i++) { g.beginPath(); g.ellipse(64, 64 + i * 13, Math.sqrt(1 - (i / 3.6) ** 2) * 52, 5, 0, 0, Math.PI); g.stroke(); } rect('#2a0d0a', 42, 14, 44, 8); rect('#2a0d0a', 42, 106, 44, 8); });
  tile(PIC.pine, 128, 256, () => {
    rect('#2a2420', 60, 200, 8, 56);
    for (let l = 0; l < 9; l++) { const y = 14 + l * 24, w = 9 + l * 6.4; g.fillStyle = l % 2 ? '#2c4648' : '#243b40'; g.beginPath(); g.moveTo(64, y - 22); for (let i = 0; i <= 8; i++) g.lineTo(64 + w - (i / 8) * 2 * w, y + 22 + (i % 2 ? -7 : 3 + R() * 5)); g.fill(); g.fillStyle = '#d8e6f2'; g.beginPath(); g.moveTo(64, y - 22); g.lineTo(64 + w * 0.86, y + 13); g.quadraticCurveTo(64 + w * 0.4, y + 3, 64 + w * 0.12, y + 9); g.quadraticCurveTo(64 - w * 0.4, y, 64 - w * 0.8, y + 12); g.fill(); }
  });
  tile(PIC.tree, 256, 256, () => {
    g.strokeStyle = '#4a3a28'; g.lineCap = 'round'; for (const [x, w] of [[128, 17], [88, 9], [172, 9]]) { g.lineWidth = w; g.beginPath(); g.moveTo(128, 256); g.quadraticCurveTo(128, 170, x, 100); g.stroke(); }
    for (let i = 0; i < 3800; i++) { const a = R() * 6.283, r = Math.sqrt(R()), x = 128 + Math.cos(a) * r * 112, y = 88 + Math.sin(a) * r * 66 + Math.abs(Math.cos(a)) * 16, lump = Math.sin(x * 0.075 + Math.sin(y * 0.05) * 2) * Math.cos(y * 0.09), l = 0.1 + 0.62 * (1 - y / 175) + lump * 0.2 + (R() - 0.5) * 0.36; g.fillStyle = `rgb(${32 + 92 * l},${52 + 104 * l},${26 + 44 * l})`; g.beginPath(); g.ellipse(x, y, 2 + R() * 3.6, 1.2 + R() * 1.8, R() * 3, 0, 7); g.fill(); }
    g.strokeStyle = '#33502a'; g.lineWidth = 2; for (let i = 0; i < 16; i++) { const x = 40 + R() * 176, y = 110 + R() * 26; g.beginPath(); g.moveTo(x, y); g.lineTo(x + R() * 6 - 3, y + 26 + R() * 64); g.stroke(); }
  });
  tile(PIC.glyph, 128, 128, () => { g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 52, 0, 7); g.stroke(); for (let i = 0; i < 8; i++) { g.save(); g.translate(64, 64); g.rotate((i * Math.PI) / 4); g.beginPath(); g.moveTo(0, -46); g.lineTo(8, -32); g.lineTo(-8, -32); g.fill(); g.restore(); } g.beginPath(); for (let i = 0; i < 90; i++) { const a = i * 0.17, r = 3 + i * 0.26; g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); } g.stroke(); });
  tile(PIC.flame, 64, 96, () => { for (const [w, y, f] of [[25, 0, '#ff5a14'], [17, 24, '#ffb02e'], [9, 48, '#fff3bf']] as const) { g.fillStyle = f; g.beginPath(); g.moveTo(32 + w * 0.2, y + 2); g.bezierCurveTo(32 + w * 1.5, y + 40, 32 + w, 95, 32, 95); g.bezierCurveTo(32 - w, 95, 32 - w * 1.4, y + 46, 32 + w * 0.2, y + 2); g.fill(); } });
  made = new pc.Texture(device, { name: 'glow-sheet', width: S * 4, height: S * 4, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true, anisotropy: 8, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
  made.setSource(c);
  return made;
}
