import * as pc from 'playcanvas';
import type { GfxPreference } from '../settings/settings.ts';

export interface DeviceInfo {
  device: pc.GraphicsDevice;
  /** 'webgpu' | 'webgl2' */
  type: string;
  renderer: string;
  /** Why it is not WebGPU, if that was wanted. */
  why?: string;
}

/**
 * Create the graphics device. WebGPU is preferred, with WebGL 2 as the fallback.
 * `?gfx=webgl2|webgpu` in the URL overrides the setting (for QA).
 */
export async function createDevice(canvas: HTMLCanvasElement, pref: GfxPreference): Promise<DeviceInfo> {
  const q = new URLSearchParams(location.search).get('gfx');
  const want = q === 'webgl2' || q === 'webgpu' ? q : pref;

  let deviceTypes: string[];
  if (want === 'webgl2') deviceTypes = [pc.DEVICETYPE_WEBGL2];
  else if (want === 'webgpu') deviceTypes = [pc.DEVICETYPE_WEBGPU, pc.DEVICETYPE_WEBGL2];
  else deviceTypes = [pc.DEVICETYPE_WEBGPU, pc.DEVICETYPE_WEBGL2];

  const device = await pc.createGraphicsDevice(canvas, {
    deviceTypes,
    // The scene is drawn into targets of its own (screen.ts, post.ts), which have the depth and the smooth edges.
    antialias: false,
    // On WebGPU the engine draws nothing to a canvas without depth.
    depth: want !== 'webgl2',
    powerPreference: 'high-performance',
    alpha: false,
  });

  return { device, type: device.deviceType, renderer: rendererName(device), why: want !== 'webgl2' && device.deviceType === 'webgl2' ? await whyNot() : undefined };
}

async function whyNot(): Promise<string> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!isSecureContext) return 'browsers allow it only on https and localhost';
  if (!gpu) return 'this browser has none';
  try { return (await gpu.requestAdapter()) ? 'starting it failed' : 'the browser refuses this graphics card or driver'; } catch (e) { return String(e).slice(0, 80); }
}

/** Chrome draws without the graphics card when it is switched off in its settings or its driver is blocked. */
export const isSoftware = (renderer: string): boolean => /swiftshader|basic render|llvmpipe|software/i.test(renderer);

function rendererName(device: pc.GraphicsDevice): string {
  const d = device as pc.GraphicsDevice & { unmaskedRenderer?: string; gpuAdapter?: { info?: { description?: string; vendor?: string; architecture?: string } } };
  if (d.unmaskedRenderer) return d.unmaskedRenderer;
  const info = d.gpuAdapter?.info;
  if (info) return [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
  return 'unknown';
}
