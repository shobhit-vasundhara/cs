import * as pc from 'playcanvas';
import { WEAPONS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import type { TeamId } from '@sandline/shared/game/rules.ts';
import { gridLit, type LightGrid, Lit } from './light-grid.ts';
import type { CollisionWorld } from '@sandline/shared/physics/world.ts';
import { type ArmRest, between, solveArm } from './ik.ts';
import { JOINT, Ragdoll } from './ragdoll.ts';
import { RODS } from './shadows.ts';
import { BODY_SLASH_L, BODY_SLASH_R, BODY_STAB, play } from './viewmodel-anim.ts';
import { loadContainer, type WeaponLibrary, type WeaponModel } from './weapon-models.ts';

const UNITS_PER_M = 39.37;
const CLIPS = ['Idle', 'Walk', 'Run', 'Sprint', 'CrouchIdle', 'CrouchWalk', 'Air'] as const;
type Clip = (typeof CLIPS)[number];
/** Ground speed (units/s) each loop was animated for, so feet do not skate. */
const STRIDE: Partial<Record<Clip, number>> = { Walk: 62, Run: 150, Sprint: 235, CrouchWalk: 48 };

interface Hold { handL: number[]; handR: number[]; fingers: Record<string, number[]> }

export class CharacterLibrary {
  readonly res = {} as Record<TeamId, pc.ContainerResource>;
  readonly tracks = {} as Record<TeamId, Map<string, pc.AnimTrack>>;
  hold!: Hold;

  static async load(app: pc.AppBase, base: string): Promise<CharacterLibrary> {
    const l = new CharacterLibrary();
    await Promise.all([
      ...(['T', 'CT'] as const).map(async (t) => {
        const r = await loadContainer(app, `${base}/characters/${t.toLowerCase()}.glb`);
        l.res[t] = r;
        for (const a of (r as unknown as { materials: pc.Asset[] }).materials) dress(app.graphicsDevice, a.resource as pc.StandardMaterial, t);
        l.tracks[t] = new Map((r as unknown as { animations: pc.Asset[] }).animations.map((a) => { const k = a.resource as pc.AnimTrack; return [k.name, k]; }));
      }),
      fetch(`${base}/characters/hold.json`).then(async (r) => { l.hold = (await r.json()) as Hold; }),
    ]);
    return l;
  }
}

/**
 * Red edge light on enemies: only where the surface turns away from the eye, so it reads as an outline and the
 * uniform stays visible. Walls hide it, like the body itself. `uRim` is set per mesh; black turns it off.
 */
const RIM_GLSL = `
uniform vec3 material_emissive;
uniform float material_emissiveIntensity;
uniform vec3 uRim;
void getEmission() {
	float edge = 1.0 - abs(dot(normalize(dVertexNormalW), dViewDirW));
	dEmission = material_emissive * material_emissiveIntensity + uRim * smoothstep(0.5, 0.95, edge);
}
`;
const RIM_WGSL = `
uniform material_emissive: vec3f;
uniform material_emissiveIntensity: f32;
uniform uRim: vec3f;
fn getEmission() {
	let edge = 1.0 - abs(dot(normalize(dVertexNormalW), dViewDirW));
	dEmission = uniform.material_emissive * uniform.material_emissiveIntensity + uniform.uRim * smoothstep(0.5, 0.95, edge);
}
`;
const RIM_ON = [0.95, 0.03, 0.015], RIM_OFF = [0, 0, 0];

/** Team colours, bright enough to read in shade: tan for T, slate blue for CT. */
function dress(device: pc.GraphicsDevice, m: pc.StandardMaterial, t: TeamId): void {
  gridLit(device, m);
  m.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('emissivePS', RIM_GLSL);
  m.getShaderChunks(pc.SHADERLANGUAGE_WGSL).set('emissivePS', RIM_WGSL);
  m.shaderChunksVersion = '2.24';
  m.emissiveMap = null;
  m.setParameter('uRim', RIM_OFF);
  m.update();
  if (/eyes|face/.test(m.name)) return;
  m.glossMap = null;
  m.glossInvert = false;
  m.gloss = /helmet|goggles|boots/.test(m.name) ? 0.45 : 0.18;
  const cloth = /uniform|mask/.test(m.name);
  const c = t === 'T' ? (cloth ? [1.15, 0.92, 0.66] : /boots/.test(m.name) ? [1, 1, 1] : [1.05, 0.85, 0.62]) : cloth ? [1.15, 1.35, 1.75] : /helmet|pouch|lambert/.test(m.name) ? [1.05, 1.2, 1.45] : [1, 1.05, 1.15];
  m.diffuse = new pc.Color(m.diffuse.r * c[0], m.diffuse.g * c[1], m.diffuse.b * c[2]);
  m.update();
}

export interface CharacterPose {
  x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number;
  ducked: boolean; onGround: boolean; busy: boolean; reloading: boolean;
}

/**
 * A rigged operator. Legs come from blended locomotion clips turned towards
 * the direction of travel; the upper body aims with IK so both hands stay on
 * whatever weapon is held.
 */
export class Character {
  readonly root = new pc.Entity('character');
  readonly team: TeamId;
  private readonly model: pc.Entity;
  private readonly eval: pc.AnimEvaluator;
  private readonly clips = {} as Record<Clip, pc.AnimClip>;
  private readonly weight = {} as Record<Clip, number>;
  private readonly bones: Record<string, pc.Entity> = {};
  private readonly guns = new Map<WeaponId, WeaponModel>();
  private readonly lib: WeaponLibrary;
  private readonly rotL: pc.Quat;
  private readonly rotR: pc.Quat;
  private readonly gripL: pc.Vec3;
  private readonly gripR: pc.Vec3;
  private readonly restL: ArmRest;
  private readonly restR: ArmRest;
  private gun: WeaponModel | null = null;
  private hipYaw = 0;
  private kick = 0;
  /** A hit still being felt: since when, which way it pushed, how hard, and whether it was the head. */
  private hitT = 9;
  private hitX = 0;
  private hitZ = 0;
  private hitK = 0;
  private hitHead = false;
  /** Speed a moment ago: what is missing to the speed of now is the lean of the body. */
  private lagX = 0;
  private lagZ = 0;
  /** Where the feet point while standing. They stay behind when the body turns, until a step brings them round. */
  private feet = NaN;
  private stepping = false;
  private still = 0;
  private air = 0;
  private dip = 0;
  private reloadT = 9;
  private reloadDur = 1;
  private lower = 0;
  private meleeT = 9;
  private readonly melee = [0, 0, 0, 0, 0, 0];
  private stab = false;
  private side = -1;
  private throwT = 1;
  private doll: Doll | null = null;
  private protect = false;
  private enemy = false;
  readonly lit = new Lit();
  private seen = true;
  private readonly renders: pc.RenderComponent[];
  private readonly fingers: [pc.Entity, pc.Quat][] = [];
  /** The bones that a fall moves, as they were modelled. */
  private readonly rest: [pc.Entity, pc.Quat][] = [];
  private readonly hipsAt: pc.Vec3;

  constructor(lib: CharacterLibrary, weapons: WeaponLibrary, team: TeamId) {
    this.team = team;
    this.lib = weapons;
    this.model = lib.res[team].instantiateRenderEntity({ castShadows: false, receiveShadows: false });
    this.model.setLocalScale(UNITS_PER_M, UNITS_PER_M, UNITS_PER_M);
    this.model.setLocalEulerAngles(0, 180, 0);
    this.root.addChild(this.model);
    this.renders = this.model.findComponents('render') as pc.RenderComponent[];
    for (const r of this.renders) {
      for (const mi of r.meshInstances) {
        const m = mi.material as pc.StandardMaterial;
        // Night-vision goggles have no place in daylight, and they glare white in the sun.
        if (m.name.startsWith('night_vis')) mi.visible = false;
        // The eye shader asks for screen-space refraction, which is wasted on something this small.
        if (m.useDynamicRefraction) { m.useDynamicRefraction = false; m.refraction = 0; m.update(); }
      }
    }
    this.lit.bind(this.model);
    // Skinned bounds: generous box around the root so culling never pops a limb.
    for (const r of this.renders) r.customAabb = new pc.BoundingBox(new pc.Vec3(0, 1, 0), new pc.Vec3(1.6, 1.4, 1.6));
    this.eval = new pc.AnimEvaluator(new pc.DefaultAnimBinder(this.model));
    for (const c of CLIPS) {
      const clip = new pc.AnimClip(lib.tracks[team].get(c)!, 0, 1, true, true);
      clip.blendWeight = 0;
      this.weight[c] = c === 'Idle' ? 1 : 0;
      this.clips[c] = clip;
      this.eval.addClip(clip);
    }
    const visit = (e: pc.GraphNode) => { this.bones[e.name] = e as pc.Entity; for (const k of e.children) visit(k); };
    visit(this.model);
    for (const [n, q] of Object.entries(lib.hold.fingers)) if (this.bones[n]) this.fingers.push([this.bones[n], new pc.Quat(q[0], q[1], q[2], q[3])]);
    // Read before any clip has moved the bones.
    const rest = (s: 'Left' | 'Right'): ArmRest => ({
      elbow: this.bones[`${s}ForeArm`].getLocalRotation().clone(), wrist: this.bones[`${s}Hand`].getLocalRotation().clone(),
      fingers: this.bones[`${s}HandMiddle1`].getLocalPosition().clone().normalize(),
    });
    for (const n of FALLING) this.rest.push([this.bones[n], this.bones[n].getLocalRotation().clone()]);
    this.hipsAt = this.bones.Hips.getLocalPosition().clone();
    this.restL = rest('Left');
    this.restR = rest('Right');
    this.curl();
    const grip = (s: 'Left' | 'Right') => {
      const c = new pc.Vec3(), pts = ['HandMiddle2', 'HandMiddle3', 'HandRing2', 'HandThumb3'].map((k) => this.bones[s + k].getPosition());
      for (const p of pts) c.add(p);
      return this.bones[`${s}Hand`].getWorldTransform().clone().invert().transformPoint(c.mulScalar(1 / pts.length)).mulScalar(UNITS_PER_M);
    };
    this.gripL = grip('Left');
    this.gripR = grip('Right');
    const h = lib.hold;
    // Turned around the barrel to where the wrist can follow: as fitted it had to bend by 80 degrees.
    this.rotL = new pc.Quat().setFromEulerAngles(0, 30, 0).mul(new pc.Quat().setFromEulerAngles(0, 0, 30)).mul(new pc.Quat(h.handL[0], h.handL[1], h.handL[2], h.handL[3]));
    this.rotR = new pc.Quat(h.handR[0], h.handR[1], h.handR[2], h.handR[3]);
  }

  setWeapon(id: WeaponId): void {
    if (this.gun?.id === id) return;
    if (this.gun) this.gun.root.enabled = false;
    let g = this.guns.get(id);
    if (!g) { g = this.lib.create(id); this.root.addChild(g.root); this.lit.bind(g.root); this.guns.set(id, g); }
    this.gun = g;
    g.root.enabled = !this.doll && this.seen;
    this.lower = 1;
    this.reloadT = 9;
  }

  muzzle(out: pc.Vec3): pc.Vec3 {
    const g = this.gun;
    if (!g) return out.copy(this.root.getPosition());
    return g.root.getWorldTransform().transformPoint(out.set(...g.meta.muzzle), out);
  }

  onFire(): void { this.kick = 1; }
  onMelee(stab: boolean): void { this.side = this.meleeT > 0.9 ? 1 : -this.side; this.meleeT = 0; this.stab = stab; }
  /** `dir`: the way the bullet flies. */
  onHit(dir: P3, damage: number, head: boolean): void {
    const l = Math.hypot(dir.x, dir.z) || 1;
    this.hitX = dir.x / l; this.hitZ = dir.z / l;
    this.hitK = Math.min(1.3, 0.45 + damage / 60);
    this.hitT = 0;
    this.hitHead = head;
  }
  onReload(duration: number): void { this.reloadT = 0; this.reloadDur = duration; }
  onThrow(): void { this.throwT = 0; }
  get dead(): boolean { return !!this.doll; }
  /** The body has come to rest. */
  get lies(): boolean { return !!this.doll?.body.rest; }

  /** Fall down from the pose of this moment. `vel` is the speed so far; `hit` pushes the body, at the head or the chest. */
  die(world: CollisionWorld, vel: P3, hit: { dir: P3; power: number; head: boolean } | null): void {
    if (this.doll) return;
    const B = this.bones, at = new Float32Array(45), put = (i: number, p: pc.Vec3) => { at[i * 3] = p.x; at[i * 3 + 1] = p.y; at[i * 3 + 2] = p.z; };
    for (const [n, i] of POINTS) put(i, B[n].getPosition());
    put(JOINT.head, B.Head.getWorldTransform().transformPoint(v.set(0, 0.1, 0.03)));
    const long = (n: string) => B[n].getLocalPosition().length() * UNITS_PER_M;
    const body = new Ragdoll(at, { arm: long('LeftForeArm'), fore: long('LeftHand'), thigh: long('LeftLeg'), shin: long('LeftFoot') }, vel, world);
    if (hit) {
      const { x, y, z } = hit.dir, k = hit.power, main = hit.head ? JOINT.head : JOINT.chest;
      body.push(main, x * k, y * k * 0.5 + k * 0.12, z * k);
      for (const i of [JOINT.armL, JOINT.armR, hit.head ? JOINT.chest : JOINT.head]) body.push(i, x * k * 0.55, y * k * 0.3, z * k * 0.55);
      for (const i of [JOINT.hips, JOINT.legL, JOINT.legR]) body.push(i, x * k * 0.3, 0, z * k * 0.3);
      // Nobody is hit dead centre: turn a little to one side.
      const s = (Math.random() - 0.5) * k * 0.7;
      body.push(JOINT.armL, z * s, 0, -x * s); body.push(JOINT.armR, -z * s, 0, x * s);
    }
    // One leg gives way before the other.
    const knee = Math.random() < 0.5 ? JOINT.kneeL : JOINT.kneeR, f = this.root.forward;
    body.push(knee, f.x * 70, 20, f.z * 70);
    const start = {} as Record<string, pc.Quat>;
    for (const n of FALLING) start[n] = B[n].getRotation().clone();
    this.doll = { body, start, hips: frame(body.p, JOINT.legL, JOINT.legR, JOINT.hips, JOINT.chest, new pc.Quat()).invert(), chest: frame(body.p, JOINT.armL, JOINT.armR, JOINT.hips, JOINT.chest, new pc.Quat()).invert(), dirs: LIMBS.map(([, , a, b]) => way(body.p, a, b, new pc.Vec3())), done: false };
    if (this.gun) this.gun.root.enabled = false;
  }

  /** Where the body lies: its hips. */
  bodyAt(out: { x: number; y: number; z: number }): void { const p = this.doll!.body.p; out.x = p[0]; out.y = p[1]; out.z = p[2]; }
  /** Let the body sink into the ground, this far. */
  sink(depth: number): void { const p = this.doll!.body.p; this.root.setPosition(p[0], p[1] - depth, p[2]); }

  /** Move the fall on and bend the skeleton to it. */
  fall(dt: number): void {
    const d = this.doll;
    if (!d || d.done) return;
    d.body.step(dt);
    d.done = d.body.rest;
    if (!this.seen) { d.done = false; return; }
    const B = this.bones, p = d.body.p, set = (n: string, turn: pc.Quat) => B[n].setRotation(qr.mul2(turn, d.start[n]));
    this.root.setPosition(p[0], p[1], p[2]);
    const hips = frame(p, JOINT.legL, JOINT.legR, JOINT.hips, JOINT.chest, TURN[0]).mul(d.hips), chest = frame(p, JOINT.armL, JOINT.armR, JOINT.hips, JOINT.chest, TURN[1]).mul(d.chest);
    B.Hips.setPosition(p[0], p[1], p[2]);
    set('Hips', hips);
    for (let i = 0; i < 3; i++) set(SPINE[i], qt.slerp(hips, chest, (i + 1) / 3));
    set('LeftShoulder', chest); set('RightShoulder', chest);
    LIMBS.forEach(([bones, from, a, b], i) => {
      const base = from === 'chest' ? chest : from === 'hips' ? hips : TURN[2 + from], t = TURN[2 + i];
      // The shortest way from where the limb would point if it only followed its parent to where it does point.
      base.transformVector(d.dirs[i], v);
      t.mul2(between(v, way(p, a, b, tgt), qt), base);
      for (const n of bones) set(n, t);
    });
  }

  revive(): void {
    this.doll = null;
    for (const [b, q] of this.rest) b.setLocalRotation(q);
    this.bones.Hips.setLocalPosition(this.hipsAt);
    this.lit.reset();
    this.feet = NaN;
    this.lagX = this.lagZ = this.dip = this.air = 0;
    this.hitT = this.reloadT = 9;
    for (const c of CLIPS) this.weight[c] = c === 'Idle' ? 1 : 0;
    if (this.gun) this.gun.root.enabled = this.seen;
  }

  /** Spawn protection shimmer. */
  setProtected(on: boolean): void {
    if (on === this.protect) return;
    this.protect = on;
    for (const r of this.renders) for (const mi of r.meshInstances) mi.setParameter('material_emissive', on ? [0.12, 0.2, 0.3] : [0, 0, 0]);
  }

  /** Red edge for people on the other side. */
  setEnemy(on: boolean): void {
    if (on === this.enemy) return;
    this.enemy = on;
    for (const r of this.renders) for (const mi of r.meshInstances) mi.setParameter('uRim', on ? RIM_ON : RIM_OFF);
  }

  /** Behind walls nothing is drawn or skinned. The game works out who can be seen. */
  setSeen(on: boolean): void {
    if (on === this.seen) return;
    this.seen = on;
    if (this.gun) this.gun.root.enabled = on && !this.doll;
    for (const r of this.renders) for (const mi of r.meshInstances) if (!mi.material?.name.startsWith('night_vis')) mi.visible = on;
  }
  get isSeen(): boolean { return this.seen; }

  /** Light of the place where this soldier stands. `k` is the share of the way to it. */
  setLight(grid: LightGrid, x: number, y: number, z: number, sun: boolean, k: number): void { this.lit.follow(grid, x, y, z, sun, k, DIMMEST); }

  /** The body as rods, for its shadow. */
  rods(out: Float32Array): void {
    let o = 0;
    for (const [a, b, r] of BODY_RODS) {
      const p = this.bones[a].getPosition(), q = this.bones[b].getPosition();
      out[o] = p.x; out[o + 1] = p.y; out[o + 2] = p.z; out[o + 3] = r; out[o + 4] = q.x; out[o + 5] = q.y; out[o + 6] = q.z;
      o += 8;
    }
    const g = this.gun;
    if (!g || !g.root.enabled) { out.fill(0, o, o + 8); return; }
    const m = g.root.getWorldTransform(), long = WEAPONS[g.id].slot === 0;
    m.transformPoint(v.set(0, long ? -1 : 0, long ? 8 : 0), v); out[o] = v.x; out[o + 1] = v.y; out[o + 2] = v.z; out[o + 3] = long ? 1.7 : 1;
    this.muzzle(v); out[o + 4] = v.x; out[o + 5] = v.y; out[o + 6] = v.z;
  }

  destroy(): void { this.root.destroy(); }

  /** Move without a new pose, for the frames in between when far away. */
  place(p: { x: number; y: number; z: number; yaw: number }): void {
    this.root.setPosition(p.x, p.y, p.z);
    this.root.setEulerAngles(0, p.yaw, 0);
  }

  update(dt: number, p: CharacterPose): void {
    this.root.setPosition(p.x, p.y, p.z);
    this.root.setEulerAngles(0, p.yaw, 0);

    // ---- legs
    const speed = Math.hypot(p.vx, p.vz), moving = speed > 12;
    let dirYaw = 0, reverse = false;
    if (moving) {
      dirYaw = wrap((Math.atan2(-p.vx, -p.vz) * 180) / Math.PI - p.yaw);
      if (Math.abs(dirYaw) > 105) { dirYaw = wrap(dirYaw + 180); reverse = true; }
    }
    this.still = moving ? 0 : this.still + dt;
    if (moving || !p.onGround || Number.isNaN(this.feet)) {
      this.hipYaw += (dirYaw - this.hipYaw) * (1 - Math.exp(-dt * 12));
      this.stepping = false;
    } else {
      // Standing: the feet hold their ground. A far turn, or standing askew for a while, takes a step.
      let off = wrap(this.feet - p.yaw);
      if (Math.abs(off) > 40 || (this.still > 0.45 && Math.abs(off) > 14)) this.stepping = true;
      if (this.stepping) {
        const go = Math.max(200, Math.abs(off) * 7) * dt;
        off = Math.abs(off) <= go ? 0 : off - Math.sign(off) * go;
        if (!off) this.stepping = false;
      }
      this.hipYaw = Math.max(-70, Math.min(70, off));
    }
    this.feet = p.yaw + this.hipYaw;
    // Knees give way on landing, more after a long fall.
    if (!p.onGround) this.air += dt;
    else if (this.air > 0) { if (this.air > 0.12) this.dip = Math.min(0.75, this.air * 1.1); this.air = 0; }
    this.dip *= Math.exp(-dt * 6.5);
    let want: Clip = 'Idle';
    if (!p.onGround) want = 'Air';
    else if (p.ducked) want = moving ? 'CrouchWalk' : 'CrouchIdle';
    else if (moving) want = speed < 105 ? 'Walk' : speed < 235 ? 'Run' : 'Sprint';
    else if (this.stepping) want = 'Walk';
    const k = 1 - Math.exp(-dt * 11);
    let sum = 0;
    for (const c of CLIPS) {
      this.weight[c] += ((c === want ? 1 : 0) - this.weight[c]) * k;
      if (this.weight[c] < 0.004) this.weight[c] = 0;
      const clip = this.clips[c], w = this.weight[c] * (1 - this.dip) + (c === 'CrouchIdle' ? this.dip : 0);
      sum += w;
      // The evaluator blends clips in order, so convert to running weights.
      clip.blendWeight = w > 0 ? w / sum : 0;
      const s = STRIDE[c];
      clip.speed = s && !moving ? 1.3 : s ? Math.max(0.5, Math.min(1.7, speed / s)) * (reverse ? -1 : 1) : 1;
    }
    this.eval.update(dt);

    const B = this.bones;
    turn(B.Hips, UP, this.hipYaw);
    // Lean into a start, a stop and a change of direction.
    const kl = 1 - Math.exp(-dt * 7);
    this.lagX += (p.vx - this.lagX) * kl; this.lagZ += (p.vz - this.lagZ) * kl;
    const ax = p.vx - this.lagX, az = p.vz - this.lagZ, al = Math.hypot(ax, az), tilt = p.onGround ? Math.min(7, al * 0.04) : 0;
    if (tilt > 0.3) { turn(B.Hips, axis.set(az / al, 0, -ax / al), tilt); turn(B.Spine1, axis, -tilt * 0.4); }
    // ---- torso: undo the hip turn, stand bladed to the target, bend with pitch
    const long = !!this.gun && WEAPONS[this.gun.id].slot === 0;
    const blade = long ? -32 : -8;
    this.hitT += dt;
    // Quick into the blow, slower out of it.
    const hit = this.hitT < 0.5 ? this.hitK * Math.min(1, this.hitT / 0.045) * Math.exp(-Math.max(0, this.hitT - 0.045) * 8) : 0;
    this.meleeT += dt;
    play(slotOf(this.gun) !== 2 ? null : this.stab ? BODY_STAB : this.side > 0 ? BODY_SLASH_L : BODY_SLASH_R, this.meleeT, STILL, this.melee);
    const twist = -this.melee[0] * 2.2;
    const yr = (p.yaw * Math.PI) / 180;
    right.set(Math.cos(yr), 0, -Math.sin(yr));
    const lean = this.weight.Run * 6 + this.weight.Sprint * 10;
    for (const s of SPINE) {
      turn(B[s], UP, (blade - this.hipYaw + twist) / 3);
      turn(B[s], right, p.pitch * 0.2 + lean / 3 + this.kick * 0.9);
    }
    if (hit > 0.01) {
      // Bend away from the blow, and turn the shoulder that it came from back.
      const push = this.hitHead ? 5 : 10, side = this.hitX * right.x + this.hitZ * right.z, ahead = this.hitX * right.z - this.hitZ * right.x;
      axis.set(this.hitZ, 0, -this.hitX);
      turn(B.Spine1, axis, hit * push);
      turn(B.Spine2, UP, hit * (ahead < 0 ? 9 : -9) * (side < 0 ? -1 : 1));
    }
    aim.setFromEulerAngles(p.pitch, p.yaw, 0);
    // Head looks where the player looks, tucked to the stock.
    turn(B.Neck, UP, -(blade + twist) * 0.5);
    turn(B.Head, UP, -(blade + twist) * 0.5);
    turn(B.Head, right, p.pitch * 0.35 - lean);
    if (hit > 0.01) turn(B.Head, axis, hit * (this.hitHead ? 24 : 7));
    this.hands(dt, p, long);
  }

  /** Close the fingers around the weapon. The locomotion clips carry open hands, so this follows every animation step. */
  private curl(): void { for (const [b, q] of this.fingers) b.setLocalRotation(q); }

  private hands(dt: number, p: CharacterPose, long: boolean): void {
    const g = this.gun, B = this.bones;
    if (!g) return;
    this.curl();
    this.kick *= Math.exp(-dt * 16);
    this.lower += ((p.busy ? 1 : 0) - this.lower) * (1 - Math.exp(-dt * 7));
    this.throwT = Math.min(1, this.throwT + dt / 0.45);
    const slot = WEAPONS[g.id].slot;
    // Grip position from the head, in the aim frame: rifles sit in the shoulder with the sights at the eye.
    const sh = B.Head.getPosition();
    if (long) off.set(2.4, -4, -11.8);
    else if (slot === 1) off.set(0.8, -3.2, -19.5);
    else if (slot === 4) off.set(3, -15, -13);
    else if (slot === 2) off.set(8, -13, -11.5);
    else off.set(6.5, -9.5, -13.5);
    off.z += this.kick * (slot === 1 ? 1 : 1.8);
    off.y -= this.lower * 5;
    if (slot === 3 && this.throwT < 1) { const s = Math.sin(this.throwT * Math.PI); off.y += s * 13; off.z -= s * 5; }
    const m = this.melee;
    off.x += m[0]; off.y += m[1]; off.z += m[2];
    rot.setFromEulerAngles(p.pitch + this.kick * 3 - this.lower * 38 - (p.reloading ? 14 : 0) + m[3], p.yaw + (p.reloading ? 14 : 0) + m[4], (p.reloading ? 24 : 0) + m[5]);
    aim.transformVector(off, pos).add(sh);
    g.root.setPosition(pos);
    g.root.setRotation(rot);

    const place = (at: pc.Vec3, hand: pc.Quat, grip: pc.Vec3) => { qh.mul2(rot, hand); qh.transformVector(grip, v); return at.sub(v); };
    pole.set(right.x * 0.75, -0.9, right.z * 0.75);
    solveArm(B.RightArm, B.RightForeArm, B.RightHand, place(tgt.copy(pos), this.rotR, this.gripR), pole, qh, this.restR, g.meta.hold ? 180 : MAX_BEND);
    // One-handed weapons follow the hand when the arm cannot reach that far, or the wrist cannot bend that far.
    if (!g.meta.hold) {
      const hand = B.RightHand.getRotation();
      g.root.setPosition(hand.transformVector(this.gripR, v).add(B.RightHand.getPosition()));
      g.root.setRotation(rot.copy(this.rotR).invert().mul2(hand, rot));
      return;
    }
    this.reloadT += dt;
    const rt = this.reloadT / this.reloadDur;
    if (p.reloading && g.meta.mag && rt < 1) this.reload(g, rt);
    else {
      off.set(...g.meta.hold);
      if (g.mag) { g.mag.setLocalPosition(0, 0, 0); g.mag.enabled = true; }
      if (g.bolt) g.bolt.setLocalPosition(0, 0, 0);
    }
    g.root.getWorldTransform().transformPoint(off, tgt);
    pole.set(-right.x * 0.6, -0.9, -right.z * 0.6);
    solveArm(B.LeftArm, B.LeftForeArm, B.LeftHand, place(tgt, this.rotL, this.gripL), pole, qh, this.restL);
  }

  /** The left hand takes the magazine out, brings a new one from the belt, and works the bolt. Sets `off` to where it is, `t` runs from 0 to 1. */
  private reload(g: WeaponModel, t: number): void {
    const { hold, mag, rack, travel } = g.meta, go = (a: number, b: number) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
    const down = go(0.2, 0.38) - go(0.44, 0.58), toMag = go(0.03, 0.17), toRack = rack ? go(0.62, 0.72) : 0, back = go(0.86, 0.98), pull = rack ? go(0.73, 0.79) - go(0.82, 0.86) : 0;
    off.set(...hold!).lerp(off, v.set(...mag!), toMag);
    off.y -= down * 13; off.z += down * 7;
    if (rack) off.lerp(off, v.set(rack[0], rack[1], rack[2] + pull * (travel ?? 2)), toRack);
    off.lerp(off, v.set(...hold!), back);
    if (g.mag) { g.mag.setLocalPosition(0, -down * 13, down * 7); g.mag.enabled = t < 0.38 || t > 0.44; }
    if (g.bolt && travel) g.bolt.setLocalPosition(0, 0, pull * travel);
  }
}

interface P3 { x: number; y: number; z: number }
/** Nobody may hide in a dark corner by the colour of their clothes alone. */
const DIMMEST = 0.34;
/** Bones at both ends of each part of the body, and how thick it is. The gun is one more. */
const BODY_RODS: readonly (readonly [string, string, number])[] = [
  ['Head', 'HeadTop_End', 4.4], ['Spine', 'Spine2', 7.4], ['LeftArm', 'RightArm', 5], ['LeftUpLeg', 'RightUpLeg', 5.4],
  ...(['Left', 'Right'] as const).flatMap((s) => [[`${s}UpLeg`, `${s}Leg`, 3.8], [`${s}Leg`, `${s}Foot`, 2.7], [`${s}Foot`, `${s}Toe_End`, 2.1], [`${s}Arm`, `${s}ForeArm`, 2.7], [`${s}ForeArm`, `${s}HandMiddle1`, 2.2]] as [string, string, number][]),
];
if (BODY_RODS.length + 1 !== RODS) throw new Error('one shadow rod for each part of the body and one for the gun');
/** A fall in progress: the points, and how bones, hips, chest and limbs stood when it began. */
interface Doll { body: Ragdoll; start: Record<string, pc.Quat>; hips: pc.Quat; chest: pc.Quat; dirs: pc.Vec3[]; done: boolean }

const POINTS = [['Hips', JOINT.hips], ['Spine2', JOINT.chest], ['LeftArm', JOINT.armL], ['LeftForeArm', JOINT.elbowL], ['LeftHand', JOINT.handL], ['RightArm', JOINT.armR], ['RightForeArm', JOINT.elbowR], ['RightHand', JOINT.handR], ['LeftUpLeg', JOINT.legL], ['LeftLeg', JOINT.kneeL], ['LeftFoot', JOINT.footL], ['RightUpLeg', JOINT.legR], ['RightLeg', JOINT.kneeR], ['RightFoot', JOINT.footR]] as const;
/** Bones that follow a line between two points, in order from the trunk outwards, with what each hangs from: a part of the trunk, or a limb of this list. */
const LIMBS: readonly (readonly [readonly string[], 'chest' | 'hips' | number, number, number])[] = [
  [['Neck', 'Head'], 'chest', JOINT.chest, JOINT.head],
  [['LeftArm'], 'chest', JOINT.armL, JOINT.elbowL], [['LeftForeArm', 'LeftHand'], 1, JOINT.elbowL, JOINT.handL],
  [['RightArm'], 'chest', JOINT.armR, JOINT.elbowR], [['RightForeArm', 'RightHand'], 3, JOINT.elbowR, JOINT.handR],
  [['LeftUpLeg'], 'hips', JOINT.legL, JOINT.kneeL], [['LeftLeg', 'LeftFoot'], 5, JOINT.kneeL, JOINT.footL],
  [['RightUpLeg'], 'hips', JOINT.legR, JOINT.kneeR], [['RightLeg', 'RightFoot'], 7, JOINT.kneeR, JOINT.footR],
];
const FALLING = ['Hips', 'Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder', ...LIMBS.flatMap(([b]) => b)];
const TURN = Array.from({ length: 2 + LIMBS.length }, () => new pc.Quat());

/** Direction from one point to another. */
function way(p: Float64Array, a: number, b: number, out: pc.Vec3): pc.Vec3 { return out.set(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]).normalize(); }

const fx = new pc.Vec3(), fy = new pc.Vec3(), fz = new pc.Vec3(), fm = new pc.Mat4();
/** How a part of the trunk is turned, from the line between its left and right point and the line up the spine. */
function frame(p: Float64Array, l: number, r: number, low: number, high: number, out: pc.Quat): pc.Quat {
  way(p, low, high, fy); way(p, l, r, fx);
  fz.cross(fx, fy).normalize(); fx.cross(fy, fz);
  fm.data.set([fx.x, fx.y, fx.z, 0, fy.x, fy.y, fy.z, 0, fz.x, fz.y, fz.z, 0, 0, 0, 0, 1]);
  return out.setFromMat4(fm);
}

/** How far a wrist bends, degrees. */
const MAX_BEND = 45;
const STILL = [0, 0, 0, 0, 0, 0], slotOf = (g: WeaponModel | null): number => (g ? WEAPONS[g.id].slot : -1);
const UP = new pc.Vec3(0, 1, 0), SPINE = ['Spine', 'Spine1', 'Spine2'] as const;
const right = new pc.Vec3(), off = new pc.Vec3(), pos = new pc.Vec3(), tgt = new pc.Vec3(), pole = new pc.Vec3(), v = new pc.Vec3(), axis = new pc.Vec3();
const aim = new pc.Quat(), rot = new pc.Quat(), qh = new pc.Quat(), qt = new pc.Quat(), qr = new pc.Quat();
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Rotate a bone about a world axis through its own joint. */
function turn(b: pc.Entity, axis: pc.Vec3, deg: number): void {
  if (Math.abs(deg) < 0.01) return;
  qt.setFromAxisAngle(axis, deg);
  b.setRotation(qr.mul2(qt, b.getRotation()));
}
