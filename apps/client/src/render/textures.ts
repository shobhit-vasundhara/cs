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

/** How often a picture on a slanted surface is read, at most. */
export const SHARP = 8;
const SAMPLING = { minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: SHARP };

let half = false;
/** Load large pictures at half their size from now on: a quarter of the memory, for weak graphics cards. */
export function halfPictures(): void { half = true; }

/** Block-compressed texture from an image, or null when this device or browser cannot. */
export async function compress(device: pc.GraphicsDevice, src: Blob | ImageBitmap, kind: TexKind, flip: boolean, name: string, wrap: { u: number; v: number }, small = false): Promise<pc.Texture | null> {
  if (!canCompress(device)) return null;
  const all = pool(), id = nextId++;
  const d = await new Promise<Done | null>((ok) => { waiting.set(id, ok); all[id % all.length].postMessage({ id, src, kind, flip, half: small && half } satisfies Job); });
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
  const blob = await res.blob(), small = await compress(device, blob, kind, flip, url, { u: pc.ADDRESS_REPEAT, v: pc.ADDRESS_REPEAT }, true);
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

/** Swap large pictures that were drawn on a canvas for compressed ones, a quarter of the size or less. */
export async function compressDrawn(device: pc.GraphicsDevice, materials: Iterable<pc.StandardMaterial>): Promise<void> {
  const uses = new Map<pc.Texture, [pc.StandardMaterial, string][]>();
  for (const m of materials) for (const k of MAPS) {
    const t = (m as unknown as Record<string, unknown>)[k] as pc.Texture | null | undefined;
    if (!t || t.width * t.height < 512 * 512 || !((t.getSource() as unknown) instanceof HTMLCanvasElement)) continue;
    uses.set(t, [...(uses.get(t) ?? []), [m, k]]);
  }
  await Promise.all([...uses].map(async ([t, at]) => {
    const bmp = await createImageBitmap(t.getSource() as unknown as HTMLCanvasElement), small = await compress(device, bmp, t.srgb ? 'color' : 'data', false, t.name, { u: t.addressU, v: t.addressV });
    bmp.close();
    if (!small) return;
    for (const [m, k] of at) { (m as unknown as Record<string, unknown>)[k] = small; m.update(); }
    t.destroy();
  }));
}

/**
 * Swap the pictures of a loaded glTF model for compressed ones, before the graphics card has seen the originals, and let
 * go of its file. The engine's meshes and clips are only views into that file, so a single one would keep all of it.
 */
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
    const small = await compress(device, src, kind, false, t.name, { u: t.addressU, v: t.addressV }, true);
    if (!small) return;
    for (const [m, k] of at) (m as unknown as Record<string, unknown>)[k] = small;
    for (const a of (res as unknown as { textures: pc.Asset[] }).textures) if (a.resource === t) a.resource = small;
    t.setReleaseSourceAfterUpload();
    t.destroy();
  }));
  for (const m of mats) m.update();
  const shown = new Set<unknown>(mats.flatMap((m) => MAPS.map((k) => m[k])));
  for (const a of (res as unknown as { textures: pc.Asset[] }).textures) {
    const t = a.resource as pc.Texture;
    t.setReleaseSourceAfterUpload();
    // Never drawn, so it would wait for its upload for ever.
    if (!shown.has(t)) t.destroy();
    // The picture as it was in the file, which the loader keeps.
    const file = a.file as { contents?: ArrayBuffer | null } | null;
    if (file) file.contents = null;
  }
  const { renders, animations } = res as unknown as { renders: pc.Asset[]; animations: pc.Asset[] };
  for (const r of renders) for (const mesh of (r.resource as { meshes?: pc.Mesh[] }).meshes ?? []) dropMesh(mesh);
  for (const a of animations) {
    const { _inputs, _outputs } = a.resource as unknown as Record<'_inputs' | '_outputs', { _data: Float32Array }[]>;
    for (const d of [..._inputs, ..._outputs]) if (d._data.byteLength < d._data.buffer.byteLength) d._data = d._data.slice();
  }
}

/** Forget the shape of a mesh that the graphics card holds. */
function dropMesh(mesh: pc.Mesh): void {
  const m = mesh as unknown as { skin: pc.Skin | null; boneAabb: unknown; _initBoneAabbs(morphs: null): void };
  // Worked out from the corners when it is first needed, which would be too late.
  if (m.skin && !m.boneAabb) m._initBoneAabbs(null);
  // The engine still asks for the size when it frees a buffer.
  for (const b of [mesh.vertexBuffer, mesh.indexBuffer[0]]) if (b) (b as unknown as { storage: { byteLength: number } }).storage = { byteLength: b.numBytes };
}

/** Give back the memory of what the graphics card holds by now. For things that never change and that no code reads again. */
export function dropCopies(root: pc.Entity | null, textures: Iterable<pc.Texture>): void {
  for (const t of textures) {
    const { _needsUpload, _levels } = t as unknown as { _needsUpload: boolean; _levels: unknown[] | null }, src = _levels?.[0];
    if (!_needsUpload && src instanceof HTMLCanvasElement) src.width = src.height = 0;
    t.setReleaseSourceAfterUpload();
  }
  for (const r of (root?.findComponents('render') ?? []) as pc.RenderComponent[]) for (const { mesh } of r.meshInstances) if (mesh) dropMesh(mesh);
}
