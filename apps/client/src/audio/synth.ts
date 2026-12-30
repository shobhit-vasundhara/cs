/**
 * Offline sound synthesis from noise, oscillators and envelopes. The game uses it for every sound that is not in the
 * recorded pack (public/assets/sounds/sounds.bin), and for all of them when the pack cannot be loaded.
 */
export type Sample = Float32Array;

function rngFactory(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Resonant band around `hz`; `q` is how narrow. Feed it one sample at a time. */
function band(sr: number, hz: number, q: number): (x: number) => number {
  const w = (2 * Math.PI * hz) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al, b = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => { const y = b * (x - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}

/** Bring the loudest sample to `peak`. */
function level(s: Sample, peak: number): Sample {
  let m = 1e-6;
  for (const v of s) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < s.length; i++) s[i] *= peak / m;
  return s;
}

/**
 * `body` is the pitch of the thump and `bodyDecay` its length, `bark` the pitch of the snarl on top, `tail` how long the
 * gas rushes and `cutoff` how bright it is, `crack` the snap of the bullet, `action` how much of the mechanism is heard.
 */
interface GunParams { body: number; bodyDecay: number; bark: number; tail: number; cutoff: number; crack: number; action: number; gain: number }

export const GUN_PARAMS: Record<string, GunParams> = {
  ak47: { body: 78, bodyDecay: 0.05, bark: 620, tail: 0.17, cutoff: 3600, crack: 1, action: 0.9, gain: 1 },
  m4a1: { body: 98, bodyDecay: 0.04, bark: 980, tail: 0.13, cutoff: 5200, crack: 1, action: 0.8, gain: 0.92 },
  mp5: { body: 128, bodyDecay: 0.028, bark: 1150, tail: 0.08, cutoff: 5200, crack: 0.5, action: 1, gain: 0.72 },
  awp: { body: 48, bodyDecay: 0.11, bark: 380, tail: 0.42, cutoff: 3000, crack: 1.3, action: 0, gain: 1.1 },
  glock: { body: 155, bodyDecay: 0.024, bark: 1350, tail: 0.075, cutoff: 5600, crack: 0.6, action: 0.8, gain: 0.72 },
  usp: { body: 128, bodyDecay: 0.03, bark: 900, tail: 0.09, cutoff: 4600, crack: 0.5, action: 0.8, gain: 0.76 },
  deagle: { body: 66, bodyDecay: 0.07, bark: 520, tail: 0.24, cutoff: 3400, crack: 1.1, action: 0.8, gain: 1.05 },
};

export function gunshot(sr: number, p: GunParams, seed: number): Sample {
  const len = Math.floor(sr * (p.tail * 4.5 + 0.22)), dry = new Float32Array(len), rnd = rngFactory(seed);
  const vary = 1 + rnd() * 0.035, bark = band(sr, p.bark * vary, 1.1), bark2 = band(sr, p.bark * 2.7 * vary, 1.6), clack = band(sr, 2600 * vary, 5), clack2 = band(sr, 4300 * vary, 7);
  let lp = 0, lp2 = 0, hp = 0, prev = 0, phase = 0, sub = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    hp = 0.86 * (hp + n - prev);
    prev = n;
    // The bullet's own snap: one sharp swing of pressure, then a breath of hiss.
    const snap = t < 0.0009 ? Math.sin((2 * Math.PI * t) / 0.0009) * 1.8 : 0, crack = (snap + hp * Math.exp(-t / 0.0035) * 1.5) * p.crack;
    // Muzzle blast: a thump that falls in pitch, with a deeper one under it.
    const f = p.body * vary * (1 + 3 * Math.exp(-t / 0.009));
    phase += (2 * Math.PI * f) / sr;
    sub += (Math.PI * f) / sr;
    const body = Math.sin(phase) * Math.exp(-t / p.bodyDecay) * 1.3 + Math.sin(sub) * Math.exp(-t / (p.bodyDecay * 1.8)) * 0.8;
    // The snarl that tells one gun from another.
    const snarl = (bark(n) * 5 + bark2(n) * 2.6) * Math.exp(-t / (p.bodyDecay * 0.7));
    const a = 1 - Math.exp((-2 * Math.PI * (p.cutoff * Math.exp(-t / (p.tail * 0.7)) + 160)) / sr);
    lp += (n - lp) * a;
    lp2 += (lp - lp2) * a;
    const gas = lp2 * (Math.exp(-t / p.tail) * 1.3 + Math.exp(-t / 0.013) * 1.8);
    // Bolt back, bolt home: short knocks on metal, too late to smear the shot itself.
    const knock = (at: number, k: number) => (t > at ? Math.exp(-(t - at) / 0.0045) * k : 0), hit = n * (knock(0.032, 1) + knock(0.068, 0.8)) * p.action;
    dry[i] = Math.tanh((crack + body + snarl + gas) * 1.5) + clack(hit) * 1.4 + clack2(hit) * 1.1;
  }
  // First echoes from walls near by give each shot its size.
  const out = new Float32Array(len), taps = [[0.037, 0.2], [0.061, 0.15], [0.097, 0.12], [0.149, 0.08], [0.211, 0.05]].map(([d, g]) => [Math.floor(d * sr), g]);
  let el = 0;
  for (let i = 0; i < len; i++) {
    let e = 0;
    for (const [d, g] of taps) if (i >= d) e += dry[i - d] * g;
    el += (e - el) * 0.16;
    out[i] = (dry[i] + el) * Math.min(1, (len - i) / (sr * 0.05));
  }
  return level(out, p.gain * 0.85);
}

/** The same shot from across the map: no snap and no mechanism, just the boom rolling between the houses. */
export function farShot(sr: number, p: GunParams, seed: number): Sample {
  const len = Math.floor(sr * (0.75 + p.tail)), out = new Float32Array(len), rnd = rngFactory(seed), taps = [0.09, 0.17, 0.29, 0.43];
  let lp = 0, lp2 = 0, ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, a = 1 - Math.exp((-2 * Math.PI * (1100 * Math.exp(-t / 0.12) + 140)) / sr);
    lp += (rnd() - lp) * a; lp2 += (lp - lp2) * a;
    ph += (2 * Math.PI * p.body * (1 + Math.exp(-t / 0.02))) / sr;
    let env = Math.exp(-t / 0.05);
    for (const d of taps) if (t > d) env += Math.exp(-(t - d) / 0.07) * 0.34 * (1 - d);
    out[i] = (lp2 * 4 * env + Math.sin(ph) * Math.exp(-t / (p.bodyDecay * 1.6)) * 0.9) * Math.min(1, t / 0.003, (len - i) / (sr * 0.1));
  }
  return level(out, p.gain * 0.7);
}

/** Bullet passing close: a dry snap and a short whistle that falls. */
export function flyby(sr: number, seed: number): Sample {
  const len = Math.floor(sr * 0.2), out = new Float32Array(len), rnd = rngFactory(seed);
  let hp = 0, prev = 0, ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    hp = 0.8 * (hp + n - prev); prev = n;
    ph += (2 * Math.PI * (2600 * Math.exp(-t / 0.07) + 500)) / sr;
    out[i] = (t < 0.0007 ? Math.sin((2 * Math.PI * t) / 0.0007) : 0) + hp * Math.exp(-t / 0.004) * 0.7 + (Math.sin(ph) * 0.12 + hp * 0.16) * Math.exp(-t / 0.045);
  }
  return level(out, 0.8);
}

/** Bullet glancing off: a whine that sinks as it tumbles away. */
export function ricochet(sr: number, seed: number): Sample {
  const len = Math.floor(sr * 0.5), out = new Float32Array(len), rnd = rngFactory(seed), top = 2700 + rnd() * 500;
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    ph += (2 * Math.PI * (top * Math.exp(-t / 0.42) * (1 + 0.012 * Math.sin(2 * Math.PI * 38 * t)))) / sr;
    out[i] = (Math.sin(ph) * 0.6 + Math.sin(ph * 1.51) * 0.25 + rnd() * 0.1) * Math.min(1, t / 0.006) * Math.exp(-t / 0.13);
  }
  return level(out, 0.5);
}

/** Empty case dropping: a few bright taps, closer and closer together. */
export function shell(sr: number, seed: number, soft: boolean): Sample {
  const len = Math.floor(sr * 0.42), out = new Float32Array(len), rnd = rngFactory(seed), f = (soft ? 2300 : 4600) * (1 + rnd() * 0.06);
  for (const [at, g] of [[0, 1], [0.11 + rnd() * 0.015, 0.55], [0.185 + rnd() * 0.01, 0.32], [0.235, 0.18]]) {
    for (let i = Math.floor(at * sr), k = 0; i < len; i++, k++) {
      const t = k / sr;
      out[i] += (Math.sin(2 * Math.PI * f * t) * 0.6 + Math.sin(2 * Math.PI * f * 1.47 * t) * 0.35 + Math.sin(2 * Math.PI * f * 2.09 * t) * 0.2 + rnd() * 0.3 * Math.exp(-t / 0.0015)) * Math.exp(-t / (soft ? 0.006 : 0.02)) * g;
    }
  }
  return level(out, 0.5);
}

/** What the shooter hears on a hit: a dull knock, with a bright tick for the head and a deep drop for a kill. */
export function hitTick(sr: number, kind: 'body' | 'head' | 'kill'): Sample {
  const len = Math.floor(sr * (kind === 'body' ? 0.09 : 0.32)), out = new Float32Array(len), rnd = rngFactory(kind.length * 31);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    ph += (2 * Math.PI * ((kind === 'kill' ? 62 : 190) * (1 + 1.6 * Math.exp(-t / 0.012)))) / sr;
    let v = Math.sin(ph) * Math.exp(-t / (kind === 'kill' ? 0.07 : 0.018)) + rnd() * 0.5 * Math.exp(-t / 0.0025);
    if (kind === 'head') v += (Math.sin(2 * Math.PI * 2950 * t) * 0.55 + Math.sin(2 * Math.PI * 4420 * t) * 0.3) * Math.exp(-t / 0.05);
    if (kind === 'kill') v += (Math.sin(2 * Math.PI * 1480 * t) * 0.22 + Math.sin(2 * Math.PI * 2220 * t) * 0.12) * Math.exp(-t / 0.075);
    out[i] = v;
  }
  return level(out, 0.6);
}

/** Explosion: pressure thump, long rumbling tail and falling debris. */
export function explosion(sr: number, size: number, seed: number): Sample {
  const rnd = rngFactory(seed), len = Math.floor(sr * (1.6 + size * 2));
  const out = new Float32Array(len);
  let lp = 0, lp2 = 0, ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    ph += (2 * Math.PI * (34 + 90 * Math.exp(-t / 0.05))) / sr;
    const a = 1 - Math.exp((-2 * Math.PI * (4200 * Math.exp(-t / (0.12 + size * 0.2)) + 130)) / sr);
    lp += (n - lp) * a; lp2 += (lp - lp2) * a;
    const debris = Math.abs(n) > 0.9985 && t > 0.25 ? n * 0.5 * Math.exp(-(t - 0.25) / 0.6) : 0;
    out[i] = Math.tanh((n * Math.exp(-t / 0.012) * 1.4 + Math.sin(ph) * Math.exp(-t / (0.18 + size * 0.35)) * 1.7 + lp2 * Math.exp(-t / (0.4 + size * 0.7)) * 3 + debris) * 1.3) * 0.9 * Math.min(1, (len - i) / (sr * 0.2));
  }
  return out;
}

/** Sum of decaying tones: beeps, stings, ear ringing. */
export function tone(sr: number, dur: number, notes: readonly (readonly [freq: number, at: number, decay: number, gain: number])[]): Sample {
  const out = new Float32Array(Math.floor(sr * dur));
  for (const [f, at, decay, gain] of notes) {
    for (let i = Math.floor(at * sr); i < out.length; i++) {
      const t = i / sr - at;
      out[i] += (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-t / decay) * Math.min(1, t / 0.004) * gain;
    }
  }
  return out;
}

/** Pressurised gas (smoke grenade). */
export function hiss(sr: number, dur: number, seed: number): Sample {
  const rnd = rngFactory(seed), out = new Float32Array(Math.floor(sr * dur));
  let prev = 0, hp = 0;
  for (let i = 0; i < out.length; i++) { const n = rnd(), t = i / sr; hp = 0.7 * (hp + n - prev); prev = n; out[i] = hp * 0.35 * Math.min(1, t / 0.03) * Math.exp(-t / (dur * 0.4)); }
  return out;
}

/** Short metallic click (mag latch, trigger, bolt). */
export function click(sr: number, freq: number, dur: number, seed: number, noise = 0.5): Sample {
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rnd = rngFactory(seed);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const env = Math.exp(-t / (dur * 0.18));
    out[i] = (Math.sin(2 * Math.PI * freq * t) * 0.5 + Math.sin(2 * Math.PI * freq * 2.71 * t) * 0.3 + rnd() * noise) * env * 0.6;
  }
  return out;
}

/** Sliding friction (mag out, bolt rack). */
export function slide(sr: number, dur: number, from: number, to: number, seed: number): Sample {
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rnd = rngFactory(seed);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const k = i / len;
    const cutoff = from + (to - from) * k;
    const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    lp += (rnd() - lp) * a;
    out[i] = lp * Math.sin(Math.PI * k) * 0.8;
  }
  return out;
}

export function concat(sr: number, parts: [Sample, number][]): Sample {
  let len = 0;
  for (const [s, at] of parts) len = Math.max(len, Math.floor(at * sr) + s.length);
  const out = new Float32Array(len);
  for (const [s, at] of parts) {
    const o = Math.floor(at * sr);
    for (let i = 0; i < s.length; i++) out[o + i] += s[i];
  }
  return out;
}

export type Surface = 'soft' | 'hard' | 'wood' | 'metal';

export function footstep(sr: number, surface: Surface, seed: number): Sample {
  const rnd = rngFactory(seed);
  const dur = surface === 'metal' ? 0.25 : 0.16;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  let lp = 0;
  const cutoff = surface === 'soft' ? 1400 : surface === 'hard' ? 3000 : surface === 'wood' ? 900 : 2500;
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    lp += (rnd() - lp) * a;
    let s = lp * Math.exp(-t / (surface === 'soft' ? 0.045 : 0.02)) * (surface === 'soft' ? 1.4 : 1);
    s += Math.sin(2 * Math.PI * (surface === 'wood' ? 140 : 90) * t) * Math.exp(-t / 0.03) * (surface === 'wood' ? 0.9 : 0.5);
    if (surface === 'metal') s += (Math.sin(2 * Math.PI * 1830 * t) + Math.sin(2 * Math.PI * 2710 * t) * 0.6) * Math.exp(-t / 0.06) * 0.18;
    if (surface === 'hard') s += rnd() * Math.exp(-t / 0.004) * 0.6; // heel tick
    out[i] = s * 0.55;
  }
  return out;
}

/** Helmet and skull: a crunch with a short ring. */
export function headshotTink(sr: number): Sample {
  const len = Math.floor(sr * 0.35), out = new Float32Array(len), rnd = rngFactory(17), crunch = band(sr, 1500, 1.2);
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    out[i] = crunch(n) * 5 * Math.exp(-t / 0.016) + Math.sin(2 * Math.PI * (110 + 160 * Math.exp(-t / 0.01)) * t) * Math.exp(-t / 0.03)
      + (Math.sin(2 * Math.PI * 2350 * t) * 0.5 + Math.sin(2 * Math.PI * 3720 * t) * 0.3 + Math.sin(2 * Math.PI * 5180 * t) * 0.14) * Math.exp(-t / 0.055);
  }
  return level(out, 0.75);
}

/** Bullet into a body: a heavy slap with a wet edge. */
export function fleshHit(sr: number, seed: number): Sample {
  const rnd = rngFactory(seed), len = Math.floor(sr * 0.17), out = new Float32Array(len), slap = band(sr, 420 + rnd() * 60, 0.9), wet = band(sr, 1700, 1.4);
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    out[i] = slap(n) * 4 * Math.exp(-t / 0.02) + wet(n) * 2 * Math.exp(-Math.abs(t - 0.022) / 0.012) + Math.sin(2 * Math.PI * (70 + 90 * Math.exp(-t / 0.012)) * t) * 1.1 * Math.exp(-t / 0.035);
  }
  return level(out, 0.75);
}

export function whoosh(sr: number, dur: number, seed: number): Sample {
  const rnd = rngFactory(seed);
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  let bp1 = 0, bp2 = 0;
  for (let i = 0; i < len; i++) {
    const k = i / len;
    const f = 600 + 2400 * Math.sin(Math.PI * k);
    const a = 1 - Math.exp((-2 * Math.PI * f) / sr);
    bp1 += (rnd() - bp1) * a;
    bp2 += (bp1 - bp2) * a;
    out[i] = (bp1 - bp2) * Math.sin(Math.PI * k) ** 2 * 1.6;
  }
  return out;
}

/** Bullet into a wall or floor: the strike, what the material answers, then grit falling. */
export function impact(sr: number, surface: Surface, seed: number): Sample {
  const rnd = rngFactory(seed), len = Math.floor(sr * (surface === 'metal' ? 0.45 : 0.3)), out = new Float32Array(len), v = 1 + rnd() * 0.12;
  const hit = band(sr, { soft: 360, hard: 1900, wood: 620, metal: 2600 }[surface] * v, 0.9), grit = band(sr, 3600, 1.5);
  // A plate rings at pitches that do not fit together, which is what makes it sound like metal.
  const ring = [1, 1.59, 2.31, 3.17].map((k, i) => [980 * v * k, 0.5 / (i + 1), 0.085 / (1 + i * 0.5)]);
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = rnd();
    let x = hit(n) * 5 * Math.exp(-t / (surface === 'soft' ? 0.024 : 0.009)) + n * 0.7 * Math.exp(-t / 0.0014) + Math.sin(2 * Math.PI * (surface === 'soft' ? 85 : 150) * v * t) * 0.8 * Math.exp(-t / 0.014);
    if (surface === 'metal') for (const [f, g, d] of ring) x += Math.sin(2 * Math.PI * f * t) * g * Math.exp(-t / d);
    if (surface === 'wood') x += (Math.sin(2 * Math.PI * 310 * v * t) + 0.5 * Math.sin(2 * Math.PI * 740 * v * t)) * Math.exp(-t / 0.026);
    if (surface !== 'metal' && t > 0.04 && Math.abs(n) > (surface === 'soft' ? 0.996 : 0.99)) x += grit(n) * 3 * Math.exp(-(t - 0.04) / 0.07);
    out[i] = x * Math.min(1, (len - i) / (sr * 0.03));
  }
  return level(out, 0.6);
}

/** Looping desert wind: slow-modulated lowpassed noise. */
export function wind(sr: number, dur: number): Sample {
  const rnd = rngFactory(99);
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  let lp = 0, lp2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const gust = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / dur) * Math.sin((2 * Math.PI * 3 * t) / dur + 1);
    const a = 0.004 + 0.01 * gust;
    lp += (rnd() - lp) * a;
    lp2 += (lp - lp2) * a;
    out[i] = lp2 * 9 * gust;
  }
  // Crossfade the loop seam.
  const fade = Math.floor(sr * 0.5);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = out[i] * k + out[len - fade + i] * (1 - k);
  }
  return out.subarray(0, len - fade);
}

export function reverbImpulse(sr: number, dur: number): [Float32Array, Float32Array] {
  const rl = rngFactory(5), rr = rngFactory(6);
  const len = Math.floor(sr * dur);
  const l = new Float32Array(len), r = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const env = Math.pow(1 - i / len, 3);
    l[i] = rl() * env;
    r[i] = rr() * env;
  }
  return [l, r];
}
