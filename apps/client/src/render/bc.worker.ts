import { encode, halve, type TexKind } from './bc.ts';

export interface Job { id: number; src: Blob | ImageBitmap; kind: TexKind; flip: boolean; /** Large pictures at half their size. */ half: boolean }
export interface Done { id: number; width: number; height: number; alpha: boolean; levels: Uint8Array[]; error?: string }

const post = (d: Done) => (self as unknown as Worker).postMessage(d, d.levels.map((l) => l.buffer));

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, src, kind, flip, half } = e.data;
  try {
    const bmp = await createImageBitmap(src, { imageOrientation: flip ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const k = half && Math.min(bmp.width, bmp.height) >= 1024 ? 2 : 1;
    // Blocks are 4 texels wide.
    let w = Math.ceil(bmp.width / k / 4) * 4, h = Math.ceil(bmp.height / k / 4) * 4;
    const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    let px: Uint8Array | Uint8ClampedArray = g.getImageData(0, 0, w, h).data;
    let alpha = kind === 'normal';
    if (kind === 'color') for (let i = 3; i < px.length && !alpha; i += 4) alpha = px[i] < 250;
    const levels: Uint8Array[] = [], width = w, height = h;
    for (;;) {
      levels.push(encode(kind === 'normal' ? swizzle(px) : px, w, h, alpha));
      if (w === 1 && h === 1) break;
      px = halve(px, w, h, kind);
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
    }
    post({ id, width, height, alpha, levels });
  } catch (err) {
    post({ id, width: 0, height: 0, alpha: false, levels: [], error: String(err) });
  }
};

/** X goes to the alpha block and Y to green, where each gets a gradient of its own; the shader works out Z. */
function swizzle(px: Uint8Array | Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(px.length);
  for (let i = 0; i < px.length; i += 4) { out[i + 1] = px[i + 1]; out[i + 3] = px[i]; }
  return out;
}
