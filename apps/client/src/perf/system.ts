import type * as pc from 'playcanvas';
import { type DeviceInfo, isSoftware } from '../render/device.ts';

interface Hints { getHighEntropyValues(keys: string[]): Promise<{ platform?: string; platformVersion?: string; architecture?: string; fullVersionList?: { brand: string; version: string }[] }> }
/** What the browser tells beyond the usual. Most of it only on https and on localhost. */
type Nav = Navigator & { deviceMemory?: number; userAgentData?: Hints; getBattery?: () => Promise<{ charging: boolean; level: number }> };

/** One line about this computer and browser. Nothing in it says who is playing. */
export async function describeSystem(info: DeviceInfo): Promise<string> {
  const nav = navigator as Nav, ua = nav.userAgent, d = info.device as pc.GraphicsDevice & { extCompressedTextureS3TC?: unknown; maxTextureSize: number };
  let system = /Windows NT [\d.]+|Mac OS X [\d_]+|Android [\d.]+|CrOS \S+|Linux/.exec(ua)?.[0] ?? '?', browser = /(?:Edg|OPR|Firefox)\/[\d.]+/.exec(ua)?.[0] ?? /(?:Chrome|Version)\/[\d.]+/.exec(ua)?.[0] ?? '?', power = '';
  try {
    const h = await nav.userAgentData?.getHighEntropyValues(['platformVersion', 'architecture', 'fullVersionList']);
    if (h) {
      // Windows 11 counts from 13 here and still says "NT 10.0" everywhere else.
      const main = Number(h.platformVersion?.split('.')[0]);
      system = `${h.platform === 'Windows' ? `Windows ${main >= 13 ? 11 : 10} (${h.platformVersion})` : `${h.platform} ${h.platformVersion}`} ${h.architecture}`;
      const b = h.fullVersionList?.find((v) => !/Not|Chromium/.test(v.brand)); if (b) browser = `${b.brand} ${b.version}`;
    }
    const b = await nav.getBattery?.();
    if (b && !b.charging && b.level >= 0) power = `, on battery ${Math.round(b.level * 100)}%`;
  } catch { /* a browser that keeps it to itself */ }
  return [
    `${system}, ${browser}`,
    `${nav.hardwareConcurrency} threads${nav.deviceMemory ? `, ${nav.deviceMemory}${nav.deviceMemory >= 8 ? '+' : ''} GB memory` : ''}${power}`,
    `${info.type}${info.why ? ` (no webgpu: ${info.why})` : ''} on ${info.renderer.slice(0, 120)}${isSoftware(info.renderer) ? ' = NO GRAPHICS CARD' : ''}, textures up to ${d.maxTextureSize}, compressed ${d.extCompressedTextureS3TC ? 'yes' : 'no'}`,
    `screen ${screen.width}x${screen.height} at ${devicePixelRatio}`,
  ].join(' | ');
}
