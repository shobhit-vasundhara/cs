import * as pc from 'playcanvas';
import type { GfxPreference } from '../settings/settings.ts';

export interface DeviceInfo {
  device: pc.GraphicsDevice;
  /** 'webgpu' | 'webgl2' */
  type: string;
  renderer: string;
}

/**
 * Create the graphics device. WebGPU is preferred, with WebGL 2 as the fallback.
 * `?gfx=webgl2|webgpu` in the URL overrides the setting (for QA).
 */
export async function createDevice(canvas: HTMLCanvasElement, pref: GfxPreference, smooth = true): Promise<DeviceInfo> {
  const q = new URLSearchParams(location.search).get('gfx');
  const want = q === 'webgl2' || q === 'webgpu' ? q : pref;

  let deviceTypes: string[];
  if (want === 'webgl2') deviceTypes = [pc.DEVICETYPE_WEBGL2];
  else if (want === 'webgpu') deviceTypes = [pc.DEVICETYPE_WEBGPU, pc.DEVICETYPE_WEBGL2];
  else deviceTypes = [pc.DEVICETYPE_WEBGPU, pc.DEVICETYPE_WEBGL2];

  const device = await pc.createGraphicsDevice(canvas, {
    deviceTypes,
    antialias: smooth,
    powerPreference: 'high-performance',
    alpha: false,
  });

  return { device, type: device.deviceType, renderer: rendererName(device) };
}

/** Chrome draws without the graphics card when it is switched off in its settings or its driver is blocked. */
export const isSoftware = (renderer: string): boolean => /swiftshader|basic render|llvmpipe|software/i.test(renderer);

/** Graphics built into the processor, as in most laptops. Apple's are fast enough. */
export const isBuiltIn = (renderer: string): boolean => /intel(?!.*\barc\b)|radeon(\(tm\))? (graphics|vega|r[2-7] )|vega \d+ (mobile|graphics)|adreno|mali/i.test(renderer);

function rendererName(device: pc.GraphicsDevice): string {
  const d = device as pc.GraphicsDevice & { unmaskedRenderer?: string; gpuAdapter?: { info?: { description?: string; vendor?: string; architecture?: string } } };
  if (d.unmaskedRenderer) return d.unmaskedRenderer;
  const info = d.gpuAdapter?.info;
  if (info) return [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
  return 'unknown';
}
