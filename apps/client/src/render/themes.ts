import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import type { Ambient, SkyArt } from './sky-art.ts';
import type { WeatherKind } from './weather.ts';

/** The look of a map, apart from its shape. The baked light uses the sun and the surface colours: run `npm run bake` after a change. */
export interface Theme {
  /** What far walls fade into. */
  haze: pc.Color;
  fogStart: number;
  fogEnd: number;
  sunColor: readonly [number, number, number];
  sunPower: number;
  /** Materials that form building walls: they get caps, plinths and dressing. */
  walls: ReadonlySet<string>;
  /** Material and height of the plinth along the foot of a wall; caps use the same material. */
  trim: string;
  plinth: number;
  /** Average colour of surfaces (linear), for the light they pass on. */
  albedo: Record<string, readonly number[]>;
  wallAlbedo: readonly number[];
  /** Strength of the light from the sky, 1 = as on de_dust2. */
  sky: number;
  /** Dressing on the walls: see decor.ts and its neighbours. */
  dress: 'town' | 'works' | 'neon' | 'temple' | 'moon' | 'polar' | 'office';
  /** Under a roof everywhere: light comes from lamps alone, and the furniture blocks it. */
  indoor?: boolean;
  /** A painted sky (sky-art.ts) with its soft light. Without it: the photographed one. */
  skyArt?: SkyArt;
  ambient?: Ambient;
  /** What stands beyond the walls. */
  beyond?: 'city' | 'jungle' | 'moon' | 'north';
  weather?: WeatherKind;
  /** Strength of the light that signs and flames throw on the map. */
  glow?: number;
  /** Site letters: sprayed on, or shining. */
  letters?: 'paint' | 'light' | 'clean';
  /** Sand blown against the walls. */
  drifts?: boolean;
  /** Added everywhere, so that nobody can hide in a black corner. */
  floorLight: readonly [number, number, number];
}

const DESERT: Theme = {
  haze: new pc.Color(0.78, 0.7, 0.56), fogStart: 1600, fogEnd: 11000,
  sunColor: [1, 0.95, 0.86], sunPower: 3,
  walls: new Set(['plaster', 'stonewall', 'sandstone', 'clay']), trim: 'trim', plinth: 14,
  albedo: { sand: [0.42, 0.33, 0.2], paving: [0.34, 0.28, 0.2], crate: [0.25, 0.16, 0.09], door: [0.2, 0.14, 0.09] }, wallAlbedo: [0.42, 0.34, 0.23],
  sky: 1, dress: 'town', drifts: true, floorLight: [0.085, 0.09, 0.1],
};

/** Late afternoon over brick and steel. */
const INDUSTRIAL: Theme = {
  haze: new pc.Color(0.66, 0.66, 0.66), fogStart: 1100, fogEnd: 7500,
  sunColor: [1, 0.89, 0.73], sunPower: 3,
  walls: new Set(['brick', 'whitebrick', 'cwall', 'cladding']), trim: 'cwall', plinth: 10,
  albedo: {
    asphalt: [0.12, 0.12, 0.115], cfloor: [0.24, 0.23, 0.22], cwall: [0.32, 0.31, 0.29], brick: [0.19, 0.11, 0.08], whitebrick: [0.46, 0.43, 0.38], cladding: [0.24, 0.24, 0.24], roofing: [0.24, 0.24, 0.24],
    crate: [0.25, 0.16, 0.09], blue: [0.05, 0.09, 0.17], red: [0.2, 0.05, 0.03], green: [0.07, 0.13, 0.09], rust: [0.12, 0.08, 0.05], steel: [0.09, 0.1, 0.1], plate: [0.12, 0.1, 0.08], yellow: [0.4, 0.26, 0.03],
  },
  wallAlbedo: [0.25, 0.22, 0.19],
  sky: 1.5, dress: 'works', floorLight: [0.14, 0.145, 0.155],
};

/** A city at night in the rain: little light from above, a lot of it from signs. */
const NEON: Theme = {
  haze: new pc.Color(0.13, 0.05, 0.17), fogStart: 900, fogEnd: 7000,
  sunColor: [0.62, 0.7, 1], sunPower: 0.5,
  walls: new Set(['tile', 'darkwall', 'shutter']), trim: 'darkwall', plinth: 12,
  albedo: { street: [0.06, 0.06, 0.07], slab: [0.12, 0.12, 0.14], box: [0.04, 0.04, 0.05] }, wallAlbedo: [0.1, 0.11, 0.13],
  sky: 1, skyArt: 'neon', ambient: { gain: 2.2, fill: [0.24, 0.22, 0.4], ground: [0.26, 0.2, 0.38], mute: 0.2 },
  dress: 'neon', beyond: 'city', weather: 'rain', letters: 'light', floorLight: [0.15, 0.14, 0.21], glow: 6,
};

/** Ruins in the jungle: warm sun, green shade. */
const TEMPLE: Theme = {
  haze: new pc.Color(0.5, 0.64, 0.5), fogStart: 700, fogEnd: 8200,
  sunColor: [1, 0.94, 0.78], sunPower: 3.1,
  walls: new Set(['ruin', 'glyph']), trim: 'moss', plinth: 7,
  albedo: { jungle: [0.06, 0.11, 0.03], flag: [0.19, 0.2, 0.13], idol: [0.24, 0.23, 0.17] }, wallAlbedo: [0.2, 0.22, 0.13],
  sky: 1, skyArt: 'temple', ambient: { gain: 2.1, fill: [0, 0.03, 0], ground: [0.26, 0.36, 0.2], mute: 0.25 },
  dress: 'temple', beyond: 'jungle', weather: 'fireflies', floorLight: [0.09, 0.115, 0.085],
};

/** No air, no haze: a hard white sun and black sky, and the cool light of the station. */
const MOON: Theme = {
  haze: new pc.Color(0.02, 0.022, 0.03), fogStart: 5000, fogEnd: 26000,
  sunColor: [1, 0.98, 0.95], sunPower: 3,
  walls: new Set(['panel', 'hull']), trim: 'hull', plinth: 12,
  albedo: { regolith: [0.16, 0.155, 0.15], deck: [0.06, 0.065, 0.07], case: [0.34, 0.33, 0.31] }, wallAlbedo: [0.42, 0.43, 0.45],
  sky: 1, skyArt: 'moon', ambient: { gain: 1, fill: [0.4, 0.46, 0.56], ground: [0.3, 0.3, 0.31], mute: 0.3 },
  dress: 'moon', beyond: 'moon', letters: 'light', floorLight: [0.12, 0.13, 0.15],
};

/** Polar night over snow: blue light from above, warm light from windows and lamps. */
const POLAR: Theme = {
  haze: new pc.Color(0.13, 0.22, 0.32), fogStart: 700, fogEnd: 8500,
  sunColor: [0.7, 0.82, 1], sunPower: 1.25,
  walls: new Set(['frostbrick', 'frostclad']), trim: 'snow', plinth: 9,
  albedo: { ...INDUSTRIAL.albedo, snow: [0.6, 0.66, 0.74], iceroad: [0.4, 0.44, 0.5] }, wallAlbedo: [0.26, 0.24, 0.25],
  sky: 1, skyArt: 'polar', ambient: { gain: 2.4, fill: [0.13, 0.19, 0.3], ground: [0.3, 0.38, 0.5], mute: 0.15 },
  dress: 'polar', beyond: 'north', weather: 'snow', floorLight: [0.1, 0.12, 0.155],
};

/** An office in the evening: white and tan surfaces under many small lamps. */
const OFFICE: Theme = {
  haze: new pc.Color(0.8, 0.74, 0.66), fogStart: 3500, fogEnd: 26000,
  sunColor: [1, 0.95, 0.88], sunPower: 0.4,
  walls: new Set(['wallwhite', 'walltan']), trim: 'terrazzo', plinth: 6,
  albedo: { marble: [0.6, 0.56, 0.49], carpet: [0.17, 0.13, 0.11], walltan: [0.38, 0.27, 0.18], ceiltan: [0.44, 0.33, 0.23] }, wallAlbedo: [0.72, 0.69, 0.62],
  sky: 1, skyArt: 'office', ambient: { gain: 1, fill: [0, 0, 0], ground: [0.42, 0.385, 0.34], mute: 0.2 },
  dress: 'office', indoor: true, letters: 'clean', floorLight: [0.14, 0.136, 0.127],
};

const THEMES: Record<NonNullable<MapDef['theme']>, Theme> = { desert: DESERT, industrial: INDUSTRIAL, neon: NEON, temple: TEMPLE, moon: MOON, polar: POLAR, office: OFFICE };

export function themeOf(map: MapDef): Theme { return THEMES[map.theme ?? 'desert']; }
