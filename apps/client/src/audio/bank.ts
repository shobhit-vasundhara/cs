import * as S from './synth.ts';

/** One recording or synthesized sound: 16 bits from the pack, or floats. */
export interface Take { pcm: Float32Array | Int16Array; rate: number }
/** `pitch`: how much faster than recorded it plays. Sounds may share their takes. */
export interface Sound { name: string; takes: Take[]; pitch: number }
export interface Bank { rate: number; sounds: Sound[]; reverb: [Float32Array, Float32Array]; wind: S.Sample }

/** Finer kinds of a sound: as loud as that one, and replaced by it when the recordings could not be loaded. */
export const LIKE: Readonly<Record<string, string>> = {
  'magout:p': 'magout', 'magin:p': 'magin', 'bolt:p': 'bolt', 'bolt:awp': 'bolt', 'step:snow': 'step:soft', 'step:grass': 'step:soft', 'step:carpet': 'step:soft',
};

/** Recorded sounds from public/assets/sounds/sounds.bin, which tools/assets/make_sounds.mjs makes. */
export function readPack(file: ArrayBuffer): Sound[] {
  const size = new DataView(file).getUint32(0, true), from = 4 + size;
  const { clips, names } = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as { clips: [at: number, length: number, rate: number][]; names: Record<string, [ids: number[], pitch: number]> };
  const takes = clips.map(([at, n, rate]): Take => ({ pcm: new Int16Array(file, from + at * 2, n), rate }));
  return Object.entries(names).map(([name, [ids, pitch]]) => ({ name, takes: ids.map((i) => takes[i]), pitch }));
}

/** Every sound of the game. What is not `recorded` is synthesized, which takes a moment, so it runs in a worker while the map loads. */
export function makeBank(sr: number, recorded: Sound[] = []): Bank {
  const sounds = [...recorded], have = new Set(recorded.map((r) => r.name));
  const add = (name: string, make: () => S.Sample[]) => { if (!have.has(name)) sounds.push({ name, takes: make().map((pcm) => ({ pcm, rate: sr })), pitch: 1 }); };
  for (const [id, p] of Object.entries(S.GUN_PARAMS)) {
    add(`fire:${id}`, () => [0, 1, 2].map((i) => S.gunshot(sr, p, 11 + i * 7 + id.length)));
    add(`far:${id}`, () => [S.farShot(sr, p, 5 + id.length)]);
  }
  add('fire:knife', () => [S.whoosh(sr, 0.28, 3), S.whoosh(sr, 0.24, 4)]);
  add('knife:hit', () => [S.click(sr, 1900, 0.2, 2, 0.9)]);
  add('magout', () => [S.concat(sr, [[S.click(sr, 1500, 0.06, 1), 0], [S.slide(sr, 0.18, 2500, 900, 2), 0.02]])]);
  add('magin', () => [S.concat(sr, [[S.slide(sr, 0.1, 900, 2000, 3), 0], [S.click(sr, 1100, 0.08, 4, 0.7), 0.09], [S.click(sr, 1700, 0.05, 5), 0.13]])]);
  add('bolt', () => [S.concat(sr, [[S.click(sr, 900, 0.07, 6), 0], [S.slide(sr, 0.12, 1800, 3500, 7), 0.03], [S.click(sr, 1300, 0.09, 8, 0.8), 0.16]])]);
  add('dryfire', () => [S.click(sr, 2100, 0.05, 9, 0.3)]);
  add('deploy', () => [S.concat(sr, [[S.slide(sr, 0.15, 600, 1500, 10), 0], [S.click(sr, 1200, 0.06, 11), 0.12]])]);
  add('zoom', () => [S.click(sr, 2600, 0.04, 12, 0.2)]);
  for (const surf of ['soft', 'hard', 'wood', 'metal'] as const) {
    add(`step:${surf}`, () => [0, 1, 2, 3].map((i) => S.footstep(sr, surf, 20 + i)));
    add(`impact:${surf}`, () => [0, 1, 2].map((i) => S.impact(sr, surf, 40 + i)));
  }
  add('explode:he', () => [S.explosion(sr, 0.3, 61), S.explosion(sr, 0.35, 62)]);
  add('explode:c4', () => [S.explosion(sr, 1.4, 63)]);
  add('explode:flash', () => [S.explosion(sr, 0.05, 64)]);
  add('explode:smoke', () => [S.hiss(sr, 2.2, 65)]);
  add('ring', () => [S.tone(sr, 3.2, [[3150, 0, 1.1, 0.3], [4720, 0, 0.7, 0.12]])]);
  add('bounce', () => [S.click(sr, 1450, 0.07, 66, 0.35), S.click(sr, 1220, 0.08, 67, 0.35)]);
  add('pin', () => [S.concat(sr, [[S.click(sr, 3300, 0.05, 68, 0.2), 0], [S.click(sr, 4100, 0.09, 69, 0.1), 0.05]])]);
  add('beep', () => [S.tone(sr, 0.12, [[2500, 0, 0.035, 0.5]])]);
  add('key', () => [S.tone(sr, 0.1, [[1900, 0, 0.025, 0.35]])]);
  add('hit', () => [S.hitTick(sr, 'body')]);
  add('hit:head', () => [S.hitTick(sr, 'head')]);
  add('killed', () => [S.hitTick(sr, 'kill')]);
  add('flyby', () => [S.flyby(sr, 90), S.flyby(sr, 91)]);
  add('ricochet', () => [S.ricochet(sr, 92), S.ricochet(sr, 93), S.ricochet(sr, 94)]);
  add('shell:hard', () => [S.shell(sr, 95, false), S.shell(sr, 96, false)]);
  add('shell:soft', () => [S.shell(sr, 97, true)]);
  add('buy', () => [S.concat(sr, [[S.slide(sr, 0.12, 900, 2600, 71), 0], [S.click(sr, 1500, 0.07, 72), 0.1]])]);
  add('radio', () => [S.concat(sr, [[S.click(sr, 2300, 0.04, 81, 0.4), 0], [S.hiss(sr, 0.16, 82), 0.03]])]);
  add('ui', () => [S.click(sr, 1800, 0.03, 73, 0.15)]);
  add('sting:start', () => [S.tone(sr, 1.4, [[196, 0, 0.4, 0.3], [293.7, 0.12, 0.4, 0.25], [392, 0.24, 0.6, 0.25]])]);
  add('sting:win', () => [S.tone(sr, 2.4, [[261.6, 0, 0.5, 0.25], [329.6, 0.13, 0.5, 0.25], [392, 0.26, 0.6, 0.25], [523.3, 0.4, 1, 0.28]])]);
  add('sting:lose', () => [S.tone(sr, 2.4, [[261.6, 0, 0.5, 0.25], [233.1, 0.2, 0.5, 0.25], [196, 0.42, 1, 0.3]])]);
  add('planted', () => [S.tone(sr, 1.6, [[440, 0, 0.16, 0.35], [440, 0.22, 0.16, 0.35], [587, 0.44, 0.5, 0.35]])]);
  add('headshot', () => [S.headshotTink(sr)]);
  add('flesh', () => [S.fleshHit(sr, 1), S.fleshHit(sr, 2)]);
  for (const [name, like] of Object.entries(LIKE)) if (!have.has(name)) sounds.push({ ...sounds.find((s) => s.name === like)!, name });
  return { rate: sr, sounds, reverb: S.reverbImpulse(sr, 1.3), wind: S.wind(sr, 9) };
}
