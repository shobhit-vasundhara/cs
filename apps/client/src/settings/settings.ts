import { DEFAULT_MAP, mapId, type MapId } from '@sandline/shared/map/index.ts';

/**
 * Player-facing settings, persisted in localStorage. Sensitivity uses the CS
 * convention (degrees per count = sensitivity * 0.022), so values carry over.
 */
export type GfxPreference = 'auto' | 'webgpu' | 'webgl2';
export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  sensitivity: number;
  /** CS-style FOV: horizontal degrees at 4:3, applied Hor+ on wider screens. */
  fov: number;
  invertY: boolean;
  rawInput: boolean;
  crosshairColor: string;
  crosshairSize: number;
  crosshairGap: number;
  crosshairThickness: number;
  crosshairDot: boolean;
  showSpeed: boolean;
  showPerf: boolean;
  gfx: GfxPreference;
  quality: QualityPreset;
  /** 0.5 .. 1 of device pixels. */
  resolutionScale: number;
  /** Lower the resolution by itself when the graphics card is too slow. */
  autoScale: boolean;
  volume: number;
  name: string;
  map: MapId;
  mode: 'bomb' | 'tdm';
  /** Players per team, bots filling empty places. */
  bots: number;
  difficulty: 'easy' | 'normal' | 'hard';
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 6,
  fov: 90,
  invertY: false,
  rawInput: true,
  crosshairColor: '#3cff6e',
  crosshairSize: 6,
  crosshairGap: 4,
  crosshairThickness: 2,
  crosshairDot: false,
  showSpeed: false,
  showPerf: false,
  gfx: 'auto',
  quality: 'medium',
  resolutionScale: 1,
  autoScale: true,
  volume: 0.8,
  name: '',
  map: DEFAULT_MAP,
  mode: 'bomb',
  bots: 5,
  difficulty: 'normal',
};

const KEY = 'sandline.settings.v5';
const OLD_KEY = 'sandline.settings.v4';
const OLD_SENSITIVITY = 2.5;

type Listener = (s: Settings) => void;

export class SettingsStore {
  private value: Settings;
  private listeners: Listener[] = [];

  constructor() {
    let stored: Partial<Settings> = {};
    try {
      const now = localStorage.getItem(KEY);
      stored = JSON.parse(now ?? localStorage.getItem(OLD_KEY) ?? '{}') as Partial<Settings>;
      // The old default was too slow. Keep a value the player picked, replace the untouched one.
      if (now === null && stored.sensitivity === OLD_SENSITIVITY) delete stored.sensitivity;
    } catch {
      stored = {};
    }
    this.value = { ...DEFAULT_SETTINGS, ...stored, map: mapId(stored.map) };
  }

  get(): Readonly<Settings> {
    return this.value;
  }

  update(patch: Partial<Settings>): void {
    this.value = { ...this.value, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* storage disabled: settings live for this session only */
    }
    for (const l of this.listeners) l(this.value);
  }

  onChange(l: Listener): void {
    this.listeners.push(l);
  }
}

/** Convert CS 4:3 horizontal FOV to the vertical FOV PlayCanvas expects (Hor+). */
export function verticalFovFromCs(fov43: number): number {
  const h = (fov43 * Math.PI) / 180;
  return (2 * Math.atan(Math.tan(h / 2) * (3 / 4)) * 180) / Math.PI;
}
