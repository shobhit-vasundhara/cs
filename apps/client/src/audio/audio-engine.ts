import { METALS } from '@sandline/shared/physics/brush.ts';
import { type Bank, makeBank, type Take } from './bank.ts';
import * as S from './synth.ts';

export type SurfaceKind = S.Surface;

/** Voices for sounds in the world. A few more are kept back for the player's own gun and the interface, so those never drop out. */
const MAX_VOICES = 40, OWN_VOICES = 16, RATE = 48000, PACK = `${import.meta.env.BASE_URL}assets/sounds/sounds.bin`;

export function surfaceOf(material: string): SurfaceKind {
  switch (material) {
    case 'ground': case 'sand': case 'jungle': case 'snow': return 'soft';
    case 'wood': case 'crate': case 'door': case 'doorpaint': case 'teak': case 'slatwood': return 'wood';
    default: return METALS.has(material) ? 'metal' : 'hard';
  }
}

/** What a step on it sounds like: floors differ more than bullet holes do. */
export function stepOf(material: string): string {
  switch (material) {
    case 'carpet': return material;
    case 'snow': case 'iceroad': return 'snow';
    case 'jungle': return 'grass';
    default: return surfaceOf(material);
  }
}

/**
 * Web Audio engine: recorded and synthesized sounds, HRTF positional playback with
 * distance filtering, a shared reverb send and a hard voice cap. Started on
 * the first user gesture (browser autoplay rules).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private reverb!: ConvolverNode;
  private readonly bank = new Map<string, { takes: AudioBuffer[]; pitch: number }>();
  private voices = 0;
  private volume = 0.8;
  private muffle: BiquadFilterNode | null = null;
  private ambience: AudioBufferSourceNode | null = null;

  /** Fewer voices and plain left-right panning, for a slow processor. */
  light = false;
  /** The sounds as the worker made them. Let go once the browser has its own copy. */
  private made: Promise<Bank> | null;

  constructor() {
    this.made = new Promise((resolve) => {
      const here = () => resolve(makeBank(RATE));
      try {
        const w = new Worker(new URL('./bank.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<Bank>) => { resolve(e.data); w.terminate(); };
        w.onerror = here;
        w.postMessage({ rate: RATE, url: new URL(PACK, location.href).href });
      } catch { here(); }
    });
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  get now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** Call from a user gesture. Safe to call repeatedly. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    // Catches peaks only and lets go fast, so a shot keeps its punch and does not duck the steps after it.
    comp.threshold.value = -8;
    comp.knee.value = 6;
    comp.ratio.value = 8;
    comp.attack.value = 0.002;
    comp.release.value = 0.09;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 22000;
    this.sfx.connect(this.muffle).connect(this.master);
    this.reverb = ctx.createConvolver();
    const wet = ctx.createGain();
    wet.gain.value = 0.16;
    this.reverb.connect(wet).connect(this.master);
    void this.fill(ctx);
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }

  /** Hand the finished sounds to the browser. */
  private async fill(ctx: AudioContext): Promise<void> {
    const b = (await this.made)!, buffer = (...channels: Float32Array[]) => {
      const out = ctx.createBuffer(channels.length, channels[0].length, b.rate);
      channels.forEach((c, i) => out.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      return out;
    };
    // Several sounds may share a take.
    const done = new Map<Take, AudioBuffer>(), sound = (t: Take): AudioBuffer => {
      let a = done.get(t);
      if (a) return a;
      a = ctx.createBuffer(1, t.pcm.length, t.rate);
      a.copyToChannel(t.pcm instanceof Int16Array ? Float32Array.from(t.pcm, (v) => v / 32768) : t.pcm as Float32Array<ArrayBuffer>, 0);
      done.set(t, a);
      return a;
    };
    for (const { name, takes, pitch } of b.sounds) this.bank.set(name, { takes: takes.map(sound), pitch });
    // A convolver wants the rate of its context, so this one is made afresh if that is another one.
    this.reverb.buffer = ctx.sampleRate === b.rate ? buffer(...b.reverb) : null;
    if (!this.reverb.buffer) { const [l, r] = S.reverbImpulse(ctx.sampleRate, 1.3), ir = ctx.createBuffer(2, l.length, ctx.sampleRate); ir.copyToChannel(l as Float32Array<ArrayBuffer>, 0); ir.copyToChannel(r as Float32Array<ArrayBuffer>, 1); this.reverb.buffer = ir; }
    this.startAmbience(buffer(b.wind));
    this.made = null;
  }

  private startAmbience(b: AudioBuffer): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0.07;
    src.connect(g).connect(this.master);
    src.start();
    this.ambience = src;
  }

  /** Deafened by a nearby blast or flash: everything dulls, then returns. */
  deafen(seconds: number): void {
    const f = this.muffle?.frequency;
    if (!f) return;
    f.cancelScheduledValues(this.now);
    f.setValueAtTime(420, this.now);
    f.exponentialRampToValueAtTime(22000, this.now + seconds);
  }

  setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const l = ctx.listener;
    const t = ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(x, t);
      l.positionY.setValueAtTime(y, t);
      l.positionZ.setValueAtTime(z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(fy, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(0, t);
      l.upY.setValueAtTime(1, t);
      l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  /**
   * Play a bank sound. `pos` null = non-positional (own weapon, UI).
   * `when` is an offset in seconds from now.
   */
  /** Radio call: a burst of static and the line in a system voice. Only voices on this machine, so nothing is sent anywhere. */
  radio(text: string): void {
    this.play('radio', null, 0.5);
    const s = window.speechSynthesis;
    if (!s || s.speaking || this.volume <= 0) return;
    const v = s.getVoices().filter((x) => x.localService && x.lang.startsWith('en')), voice = v.find((x) => /^(Daniel|Alex|Microsoft David|Microsoft Mark)/.test(x.name)) ?? v[0];
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.rate = 1.25; u.pitch = 0.8; u.volume = Math.min(1, this.volume * 0.8);
    s.speak(u);
  }

  play(name: string, pos: { x: number; y: number; z: number } | null, volume = 1, when = 0, rate = 1): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const sound = this.bank.get(name);
    if (!sound) return;
    const most = this.light ? MAX_VOICES / 2 : MAX_VOICES;
    if (this.voices >= (pos ? most : most + OWN_VOICES)) return;
    const src = ctx.createBufferSource();
    src.buffer = sound.takes[(Math.random() * sound.takes.length) | 0];
    src.playbackRate.value = rate * sound.pitch * (0.97 + Math.random() * 0.06);
    const g = ctx.createGain();
    g.gain.value = volume;
    let tail: AudioNode = g;
    src.connect(g);
    if (pos) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const l = ctx.listener;
      const lx = l.positionX ? l.positionX.value : 0, ly = l.positionY ? l.positionY.value : 0, lz = l.positionZ ? l.positionZ.value : 0;
      const dist = Math.hypot(pos.x - lx, pos.y - ly, pos.z - lz);
      lp.frequency.value = Math.max(1200, 20000 - dist * 4.5); // air absorption
      const pan = ctx.createPanner();
      pan.panningModel = this.light ? 'equalpower' : 'HRTF';
      pan.distanceModel = 'inverse';
      pan.refDistance = 160;
      pan.rolloffFactor = 1.1;
      pan.maxDistance = 8000;
      pan.positionX.value = pos.x;
      pan.positionY.value = pos.y;
      pan.positionZ.value = pos.z;
      g.connect(lp).connect(pan);
      tail = pan;
    }
    tail.connect(this.sfx);
    tail.connect(this.reverb);
    this.voices++;
    src.onended = () => {
      this.voices--;
      tail.disconnect();
    };
    src.start(ctx.currentTime + when);
  }

  /** Someone else's shot: sharp near by, a rolling boom from far away, and both in between. */
  shot(weapon: string, pos: { x: number; y: number; z: number }, dist: number, volume: number): void {
    const far = Math.max(0, Math.min(1, (dist - 900) / 1300));
    if (far < 1) this.play(`fire:${weapon}`, pos, volume * (1 - far * far));
    if (far > 0) this.play(`far:${weapon}`, pos, volume * 1.3 * far);
  }

  stopAll(): void {
    this.ambience?.stop();
  }
}
