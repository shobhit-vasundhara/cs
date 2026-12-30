/**
 * Cuts the recorded sounds out of the CC0 packs named in apps/client/public/assets/LICENSES.md and packs them into one
 * file, public/assets/sounds/sounds.bin. Sounds that are not on the list below stay synthesized (src/audio/synth.ts).
 *
 *   node tools/assets/make_sounds.mjs <folder>
 *
 * <folder> holds the packs as 16-bit mono WAV files: mil (military_sfx_pack curated), ken (Kenney Impact Sounds), fan
 * (Fantozzi footsteps), metal (metal steps) and wood (100 CC0 wood and metal SFX). On a Mac, for each file:
 *   afconvert -f WAVE -d LEI16@44100 -c 1 --mix in.ogg out.wav
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LIKE, makeBank } from '../../apps/client/src/audio/bank.ts';

const from = process.argv[2], out = new URL('../../apps/client/public/assets/sounds/', import.meta.url);
if (!from) { console.error('usage: node tools/assets/make_sounds.mjs <folder with the packs as wav>'); process.exit(1); }
const SRC = 44100;

/** Piece of a file, in ms. `k` gain when several are mixed, `pitch` above 1 is higher and shorter, `hp` / `lp` filters in Hz. */
const cut = (f, a = 0, b = 1e9, o = {}) => ({ f, a, b, k: 1, pitch: 1, ...o });
const n5 = (f, list) => list.map((i) => cut(`${f}${i}`));
const AR = 'mil/ar_', PI = 'mil/pi_hand_', REV = 'mil/pi_rev_', EXP = 'mil/fx_exp_single_near_0', SR = 'mil/sr_';
/** name: [takes, rate, longest ms]. A take is one piece, or several that are mixed (`{ mix }`) or follow each other (`{ row }`). */
const SOUNDS = {
  'fire:ak47': [[1, 2, 3].map((i) => cut(`${AR}single_near_0${i}`)), 44100, 900],
  'fire:m4a1': [[[330, 1250], [3310, 4200], [5970, 6900]].map(([a, b]) => cut('mil/br_single_near_01', a, b, { pitch: 1.1, hp: 110 })), 44100, 720],
  'fire:awp': [[[1, 2, 3], [1.04, 1, 4]].map(([p, i, j]) => ({ mix: [cut(`${SR}single_near_02`, 0, 690, { pitch: 0.92 * p }), cut(`${SR}single_near_0${j}`, 0, 1300, { k: 0.8, pitch: 0.95 * p }), cut(`mil/mg_single_near_04`, 0, 1500, { k: 0.9 * i, lp: 400 })] })), 44100, 1400],
  'fire:mp5': [[1.1, 1.16].map((pitch) => cut(`${PI}single_near_04`, 0, 1e9, { pitch, hp: 140 })), 44100, 420],
  'fire:glock': [[[10, 700], [1595, 2300], [3160, 3850]].map(([a, b]) => cut(`${REV}single_near_04`, a, b, { pitch: 1.12, hp: 120 })), 44100, 460],
  'fire:usp': [[[265, 900], [2800, 3400], [5515, 6200]].map(([a, b]) => cut(`${PI}single_near_05`, a, b, { pitch: 0.92 })), 44100, 560],
  'fire:deagle': [[[0, 900], [992, 1900], [1932, 2850]].map(([a, b]) => ({ mix: [cut(`${REV}single_near_03`, a, b, { pitch: 0.9 }), cut('mil/mg_single_near_04', 0, 900, { k: 0.5, lp: 500 })] })), 44100, 850],
  far: [[cut(`${AR}single_far_01`), cut('mil/br_single_near_01', 7675, 9300, { lp: 900, pitch: 0.95 })], 22050, 1500],
  magout: [[cut(`${AR}magout_near_01`, 150, 520), cut(`${AR}reload_near_02`, 0, 420)], 32000, 400],
  magin: [[cut(`${AR}magout_near_01`, 800, 1330), cut(`${AR}reload_near_02`, 560, 1050)], 32000, 500],
  bolt: [[cut(`${AR}reload_near_02`, 1330, 1820), cut(`${AR}reload_near_01`, 850, 1320)], 32000, 480],
  'magout:p': [[cut(`${PI}reload_near_02`, 130, 480)], 32000, 350],
  'magin:p': [[cut(`${PI}reload_near_03`, 190, 640)], 32000, 420],
  'bolt:p': [[cut(`${PI}reload_near_04`, 1180, 1460)], 32000, 300],
  'bolt:awp': [[{ row: [cut(`${SR}bolt_near_02`, 85, 560, { pitch: 1.15 }), cut(`${SR}bolt_near_02`, 840, 1420, { pitch: 1.15 })] }], 32000, 1000],
  dryfire: [[cut(`${REV}empty_near_01`)], 32000, 110],
  deploy: [[cut(`${AR}reload_near_03`, 5, 330), cut(`${AR}reload_near_03`, 710, 1050)], 32000, 320],
  pin: [[cut('wood/metal_spring_02', 0, 190)], 32000, 190],
  'knife:hit': [[cut('wood/metal_hit_02'), cut('wood/metal_hit_05')], 32000, 260],
  bounce: [n5('ken/impactMetal_light_00', [1, 2, 4]), 32000, 240],
  flesh: [n5('ken/impactPunch_medium_00', [0, 1, 3]), 32000, 260],
  ricochet: [[cut('mil/fx_imp_single_near_02'), cut('mil/fx_imp_single_near_01', 425, 840), cut('mil/fx_imp_single_near_01', 840, 1350)], 32000, 480],
  'step:soft': [[...n5('fan/Fantozzi-SandL', [1, 2, 3]), cut('fan/Fantozzi-SandR2', 120), cut('fan/Fantozzi-SandR3')], 32000, 280],
  'step:hard': [[...n5('fan/Fantozzi-StoneL', [1, 2, 3]), ...n5('fan/Fantozzi-StoneR', [1, 2, 3])], 32000, 280],
  'step:wood': [[0, 1, 2, 4].map((i) => ({ mix: [cut(`ken/footstep_wood_00${i}`), cut(`fan/Fantozzi-Stone${i % 2 ? 'R' : 'L'}${1 + (i % 3)}`, 0, 1e9, { k: 0.35, lp: 2500 })] })), 32000, 250],
  'step:metal': [n5('metal/metal_steps_', ['07', '09', '11', '23', '25']), 32000, 230],
  'step:snow': [n5('ken/footstep_snow_00', [0, 1, 2, 3, 4]), 32000, 330],
  'step:grass': [n5('ken/footstep_grass_00', [0, 1, 2, 4]), 32000, 360],
  'step:carpet': [n5('ken/footstep_carpet_00', [0, 1, 3]), 32000, 140],
  'impact:hard': [[1, 2, 4].map((i) => ({ mix: [cut(`ken/impactMining_00${i}`, 0, 1e9, { hp: 150 }), cut(`fan/Fantozzi-Stone${i % 2 ? 'L' : 'R'}${1 + (i % 3)}`, 0, 1e9, { k: 0.7, hp: 700 })] })), 32000, 300],
  'impact:soft': [[1, 3, 4].map((i) => ({ mix: [cut(`ken/impactSoft_medium_00${i}`), cut(`fan/Fantozzi-SandL${1 + (i % 3)}`, 0, 1e9, { k: 0.5 })] })), 32000, 260],
  'impact:wood': [[[0, '03'], [2, '07'], [4, '01']].map(([i, j]) => ({ mix: [cut(`ken/impactWood_medium_00${i}`), cut(`wood/wood_hit_${j}`, 0, 1e9, { k: 0.8 })] })), 32000, 280],
  'impact:metal': [[[0, '01'], [3, '04'], [0, '03']].map(([i, j]) => ({ mix: [cut(`ken/impactMetal_medium_00${i}`), cut(`wood/metal_hit_${j}`, 0, 1e9, { k: 0.7 })] })), 32000, 300],
  'explode:he': [[cut(`${EXP}4`), cut(`${EXP}1`, 0, 2200)], 32000, 1900],
  'explode:c4': [[{ mix: [cut(`${EXP}2`, 0, 3230), cut(`${EXP}1`, 0, 3230, { k: 0.8, pitch: 0.85 })] }], 32000, 3300],
  'explode:flash': [[cut(`${EXP}3`)], 32000, 1000],
};
/** The one far shot serves every gun at a pitch of its own. */
const FAR = { ak47: 0.95, m4a1: 1.08, awp: 0.78, mp5: 1.25, glock: 1.32, usp: 1.2, deagle: 0.88 };

const files = new Map();
function wav(name) {
  let s = files.get(name);
  if (s) return s;
  const b = readFileSync(`${from}/${name}.wav`);
  for (let p = 12; p < b.length - 8;) {
    const id = b.toString('latin1', p, p + 4), n = b.readUInt32LE(p + 4);
    if (id === 'fmt ' && (b.readUInt16LE(p + 10) !== 1 || b.readUInt32LE(p + 12) !== SRC || b.readUInt16LE(p + 22) !== 16)) throw new Error(`${name}: not mono, 16 bits, ${SRC} Hz`);
    if (id === 'data') { s = Float32Array.from({ length: Math.min(n, b.length - p - 8) >> 1 }, (_, i) => b.readInt16LE(p + 8 + i * 2) / 32768); break; }
    p += 8 + n + (n & 1);
  }
  files.set(name, s);
  return s;
}
/** Second-order low or high pass, run `times` times. */
function filter(s, rate, hz, high, times = 1) {
  const w = (2 * Math.PI * hz) / rate, c = Math.cos(w), al = Math.sin(w) / 1.414, a0 = 1 + al, b1 = (high ? -(1 + c) : 1 - c) / a0, b0 = (high ? 1 + c : 1 - c) / 2 / a0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  for (; times > 0; times--) { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; s = s.map((x) => { const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; return (y1 = y); }); }
  return s;
}
function resample(s, step) {
  return Float32Array.from({ length: Math.floor((s.length - 3) / step) }, (_, i) => {
    const x = i * step, j = Math.floor(x), t = x - j, a = s[j - 1] ?? s[j], b = s[j], c = s[j + 1], d = s[j + 2];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  });
}
const peak = (s) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
/** The cut-out piece at `rate`, from the moment it starts to sound. */
function piece({ f, a, b, pitch, hp, lp }, rate) {
  let s = wav(f).slice(Math.floor(a * SRC / 1000), Math.floor(Math.min(b, 1e6) * SRC / 1000));
  const step = pitch * SRC / rate;
  if (hp) s = filter(s, SRC, hp, true);
  if (lp) s = filter(s, SRC, lp, false, 2);
  if (step > 1.01) s = filter(s, SRC, (SRC / step) * 0.46, false, 2);
  s = resample(s, step);
  const m = peak(s), start = Math.max(0, s.findIndex((v) => Math.abs(v) > m * 0.06) - Math.floor(rate * 0.0015));
  return s.slice(start).map((v) => v / m);
}
function take(t, rate) {
  if (t.mix) { const p = t.mix.map((c) => [piece(c, rate), c.k]), o = new Float32Array(Math.max(...p.map(([s]) => s.length))); for (const [s, k] of p) s.forEach((v, i) => { o[i] += v * k; }); return o; }
  if (t.row) { const p = t.row.map((c) => piece(c, rate)), o = new Float32Array(p.reduce((n, s) => n + s.length, 0)); let at = 0; for (const s of p) { const n = s.length; s.forEach((v, i) => { o[at + i] = v * Math.min(1, (n - i) / (rate * 0.02)); }); at += n; } return o; }
  return piece(t, rate);
}
/** Loudest 40 ms, without the lowest bass, which small speakers do not play. */
function loud(s, rate) {
  const q = filter(s, rate, 120, true), n = Math.floor(rate * 0.04), hop = n >> 2;
  let best = 1e-9;
  for (let i = 0; i < Math.max(1, q.length - n); i += hop) { let e = 0; for (let k = i; k < Math.min(q.length, i + n); k++) e += q[k] * q[k]; best = Math.max(best, Math.sqrt(e / n)); }
  return best;
}

const synth = makeBank(48000), old = new Map(synth.sounds.map((s) => [s.name, loud(s.takes[0].pcm, s.takes[0].rate)]));
const clips = [], pcm = [], names = {};
let at = 0;
for (const [name, [takes, rate, longest]] of Object.entries(SOUNDS)) {
  const ids = [];
  for (const t of takes) {
    let s = take(t, rate).slice(0, Math.floor(rate * longest / 1000));
    const quiet = peak(s) * 0.004;
    let end = s.length;
    while (end > rate * 0.03 && Math.abs(s[end - 1]) < quiet) end--;
    s = s.slice(0, end);
    const fade = Math.floor(Math.min(end * 0.35, rate * 0.12)), want = old.get(name === 'far' ? 'far:ak47' : LIKE[name] ?? name);
    if (!want) throw new Error(`${name}: nothing to compare its loudness with`);
    const k = want / loud(s, rate);
    // Peaks above the top are rounded off, as a microphone near a gun does it.
    s = s.map((v, i) => { const x = v * k * Math.min(1, i / (rate * 0.0005), (end - i) / fade); return Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((Math.abs(x) - 0.7) / 0.28)); });
    ids.push(clips.length);
    clips.push([at, s.length, rate]);
    at += s.length;
    pcm.push(Int16Array.from(s, (v) => Math.round(v * 32767)));
    console.log(name.padEnd(14), `${(s.length / rate).toFixed(2)} s`, `gain ${(20 * Math.log10(k)).toFixed(1)} dB`, `peak ${peak(s).toFixed(2)}`, `loud ${loud(s, rate).toFixed(3)} / ${want.toFixed(3)}`);
  }
  if (name === 'far') for (const [gun, pitch] of Object.entries(FAR)) names[`far:${gun}`] = [ids, pitch];
  else names[name] = [ids, 1];
}
let head = JSON.stringify({ clips, names });
head += ' '.repeat((4 - ((head.length + 4) % 4)) % 4);
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('sounds.bin', out), Buffer.concat([size, Buffer.from(head, 'latin1'), ...pcm.map((p) => Buffer.from(p.buffer))]));
console.log(`${clips.length} clips, ${(at * 2 / 1e6).toFixed(1)} MB, ${(at * 4 / 1e6).toFixed(1)} MB in the browser`);
