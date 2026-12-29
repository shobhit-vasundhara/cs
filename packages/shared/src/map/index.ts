import { buildDust } from './de-dust.ts';
import { buildFoundry } from './de-foundry.ts';
import { buildNeon } from './de-neon.ts';
import { buildTemple } from './de-temple.ts';
import { buildMoonbase } from './de-moonbase.ts';
import { buildPolar } from './de-polar.ts';
import { buildOffice } from './de-office.ts';
import { buildOffice2 } from './de-office2.ts';
import type { MapDef } from './types.ts';

/** Every map players can choose, the default first. To add one: write its builder, list it here, run `npm run bake`. */
export const MAPS = [
  { id: 'de_dust2', title: 'Dust II', about: 'Desert town, long and short fights', build: buildDust },
  { id: 'de_foundry', title: 'Foundry', about: 'Old steelworks, small and close', build: buildFoundry },
  { id: 'de_neon', title: 'Neon', about: 'Night market in the rain, strong mid', build: buildNeon },
  { id: 'de_temple', title: 'Temple', about: 'Jungle ruins, one lane decides B', build: buildTemple },
  { id: 'de_moonbase', title: 'Moonbase', about: 'Station on the moon, three even lanes', build: buildMoonbase },
  { id: 'de_polar', title: 'Polar', about: 'Snowed-in trains, quick rotations', build: buildPolar },
  { id: 'de_office', title: 'Office', about: 'Company floor, close fights between desks', build: buildOffice },
  { id: 'de_office2', title: 'Office 2', about: 'One straight line: lounge, cabins, desks, infinity desk', build: buildOffice2 },
] as const satisfies readonly { id: string; title: string; about: string; build: () => MapDef }[];

export type MapId = (typeof MAPS)[number]['id'];
export const DEFAULT_MAP: MapId = MAPS[0].id;

/** Anything unknown, such as a value from an old page or a stranger, becomes the default. */
export function mapId(v: unknown): MapId {
  return MAPS.find((m) => m.id === v)?.id ?? DEFAULT_MAP;
}

const built = new Map<MapId, MapDef>();
/** Maps are built once and never changed after that. */
export function getMap(id: MapId): MapDef {
  let m = built.get(id);
  if (!m) built.set(id, (m = MAPS.find((k) => k.id === id)!.build()));
  return m;
}
