import * as pc from 'playcanvas';
import type { TexKind } from './bc.ts';
import type { Done, Job } from './bc.worker.ts';

let workers: Worker[] | null = null, broken = false, nextId = 0;
const waiting = new Map<number, (d: Done | null) => void>();

function pool(): Worker[] {
  if (workers) return workers;
  const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
  workers = Array.from({ length: n }, () => {
    const w = new Worker(new URL('./bc.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Done>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
    w.onerror = () => { broken = true; for (const f of waiting.values()) f(null); waiting.clear(); };
    return w;
  });
  return workers;
}

/** Close the workers once everything is loaded. */
export function endCompression(): void { for (const w of workers ?? []) w.terminate(); workers = null; }

function canCompress(device: pc.GraphicsDevice): boolean {
  const d = device as pc.GraphicsDevice & { extCompressedTextureS3TC?: unknown; extCompressedTextureS3TC_SRGB?: unknown };
  return !broken && !!d.extCompressedTextureS3TC && (device.isWebGPU || !!d.extCompressedTextureS3TC_SRGB) && typeof OffscreenCanvas !== 'undefined';
}

const SAMPLING = { minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: 8 };

/** Block-compressed texture from an image, or null when this device or browser cannot. */
async function compress(device: pc.GraphicsDevice, src: Blob | ImageBitmap, kind: TexKind, flip: boolean, name: string, wrap: { u: number; v: number }): Promise<pc.Texture | null> {
  if (!canCompress(device)) return null;
  const all = pool(), id = nextId++;
  const d = await new Promise<Done | null>((ok) => { waiting.set(id, ok); all[id % all.length].postMessage({ id, src, kind, flip } satisfies Job); });
  if (!d || d.error) { if (d) console.warn('[textures]', name, d.error); return null; }
  const tex = new pc.Texture(device, {
    name, width: d.width, height: d.height, mipmaps: true, levels: d.levels,
    format: kind === 'color' ? (d.alpha ? pc.PIXELFORMAT_DXT5_SRGBA : pc.PIXELFORMAT_DXT1_SRGB) : d.alpha ? pc.PIXELFORMAT_DXT5 : pc.PIXELFORMAT_DXT1,
    type: kind === 'normal' ? pc.TEXTURETYPE_SWIZZLEGGGR : pc.TEXTURETYPE_DEFAULT,
    addressU: wrap.u, addressV: wrap.v, ...SAMPLING,
  });
  // The graphics card has its own copy. After a reset of the card the page starts over: see main.ts.
  tex.setReleaseSourceAfterUpload();
  return tex;
}

export async function loadTexture(device: pc.GraphicsDevice, url: string, kind: TexKind, flip = true): Promise<pc.Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`asset ${url}: HTTP ${res.status}`);
  const blob = await res.blob(), small = await compress(device, blob, kind, flip, url, { u: pc.ADDRESS_REPEAT, v: pc.ADDRESS_REPEAT });
  if (small) return small;
  const bmp = await createImageBitmap(blob, { imageOrientation: flip ? 'flipY' : 'none' });
  const tex = new pc.Texture(device, {
    name: url, width: bmp.width, height: bmp.height, format: kind === 'color' ? pc.PIXELFORMAT_SRGBA8 : pc.PIXELFORMAT_RGBA8, mipmaps: true,
    addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT, ...SAMPLING,
  });
  tex.setSource(bmp);
  tex.setReleaseSourceAfterUpload();
  return tex;
}

export const MAPS = ['diffuseMap', 'normalMap', 'glossMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'opacityMap', 'specularMap', 'specularityFactorMap', 'clearCoatMap', 'clearCoatGlossMap', 'clearCoatNormalMap', 'sheenMap', 'sheenGlossMap', 'refractionMap', 'thicknessMap'] as const;

/** Swap the pictures of a loaded glTF model for compressed ones, before the graphics card has seen the originals. */
export async function compressModel(device: pc.GraphicsDevice, res: pc.ContainerResource): Promise<void> {
  const mats = (res as unknown as { materials: pc.Asset[] }).materials.map((a) => a.resource as unknown as Record<string, unknown> & pc.StandardMaterial);
  const uses = new Map<pc.Texture, { kind: TexKind; at: [pc.StandardMaterial, string][] }>();
  for (const m of mats) for (const k of MAPS) {
    const t = m[k] as pc.Texture | null | undefined;
    if (!t) continue;
    const u = uses.get(t) ?? { kind: /ormalMap$/.test(k) ? 'normal' : t.srgb ? 'color' : 'data', at: [] };
    u.at.push([m, k]);
    uses.set(t, u);
  }
  await Promise.all([...uses].map(async ([t, { kind, at }]) => {
    const src = t.getSource() as unknown;
    if (!(src instanceof ImageBitmap) || t.width < 64 || t.height < 64) return;
    // A normal map also read as something else must keep its channels.
    if (kind === 'normal' && at.some(([, k]) => !/ormalMap$/.test(k))) return;
    const small = await compress(device, src, kind, false, t.name, { u: t.addressU, v: t.addressV });
    if (!small) return;
    for (const [m, k] of at) (m as unknown as Record<string, unknown>)[k] = small;
    for (const a of (res as unknown as { textures: pc.Asset[] }).textures) if (a.resource === t) a.resource = small;
    t.destroy();
  }));
  for (const m of mats) m.update();
  for (const a of (res as unknown as { textures: pc.Asset[] }).textures) {
    (a.resource as pc.Texture).setReleaseSourceAfterUpload();
    // The picture as it was in the file, which the loader keeps.
    const file = a.file as { contents?: ArrayBuffer | null } | null;
    if (file) file.contents = null;
  }
}

/** Give back the memory of what the graphics card holds by now. For things that never change and that no code reads again. */
export function dropCopies(root: pc.Entity, textures: Iterable<pc.Texture>): void {
  for (const t of textures) {
    const { _needsUpload, _levels } = t as unknown as { _needsUpload: boolean; _levels: unknown[] | null }, src = _levels?.[0];
    if (!_needsUpload && src instanceof HTMLCanvasElement) src.width = src.height = 0;
    t.setReleaseSourceAfterUpload();
  }
  for (const r of root.findComponents('render') as pc.RenderComponent[]) for (const { mesh } of r.meshInstances) {
    if (!mesh) continue;
    // The engine still asks for the size when it frees a buffer.
    for (const b of [mesh.vertexBuffer, mesh.indexBuffer[0]]) if (b) (b as unknown as { storage: { byteLength: number } }).storage = { byteLength: b.numBytes };
  }
}
