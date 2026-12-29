import * as pc from 'playcanvas';
import { WEAPONS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import type { TeamId } from '@sandline/shared/game/rules.ts';
import { setSunlit } from './lightmap.ts';
import { type ArmRest, solveArm } from './ik.ts';
import { BODY_SLASH_L, BODY_SLASH_R, BODY_STAB, play } from './viewmodel-anim.ts';
import { loadContainer, type WeaponLibrary, type WeaponModel } from './weapon-models.ts';

const UNITS_PER_M = 39.37;
const CLIPS = ['Idle', 'Walk', 'Run', 'Sprint', 'CrouchIdle', 'CrouchWalk', 'Air', 'Death'] as const;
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
        for (const a of (r as unknown as { materials: pc.Asset[] }).materials) dress(a.resource as pc.StandardMaterial, t);
        l.tracks[t] = new Map((r as unknown as { animations: pc.Asset[] }).animations.map((a) => { const k = a.resource as pc.AnimTrack; return [k.name, k]; }));
      }),
      fetch(`${base}/characters/hold.json`).then(async (r) => { l.hold = (await r.json()) as Hold; }),
    ]);
    return l;
  }
}

/**
 * Red edge light on enemies: strongest where the surface turns away from the eye, so it reads as an outline and the
 * uniform stays visible. Walls hide it, like the body itself. `uRim` is set per mesh; black turns it off.
 */
const RIM_GLSL = `
uniform vec3 material_emissive;
uniform float material_emissiveIntensity;
uniform vec3 uRim;
void getEmission() {
	float edge = 1.0 - abs(dot(normalize(dVertexNormalW), dViewDirW));
	dEmission = material_emissive * material_emissiveIntensity + uRim * (0.05 + edge * edge * edge);
}
`;
const RIM_WGSL = `
uniform material_emissive: vec3f;
uniform material_emissiveIntensity: f32;
uniform uRim: vec3f;
fn getEmission() {
	let edge = 1.0 - abs(dot(normalize(dVertexNormalW), dViewDirW));
	dEmission = uniform.material_emissive * uniform.material_emissiveIntensity + uniform.uRim * (0.05 + edge * edge * edge);
}
`;
const RIM_ON = [1.7, 0.05, 0.02], RIM_OFF = [0, 0, 0];

/** Team colours, bright enough to read in shade: tan for T, slate blue for CT. */
function dress(m: pc.StandardMaterial, t: TeamId): void {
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
  const c = t === 'T' ? (cloth ? [1.15, 0.92, 0.66] : /boots/.test(m.name) ? [1, 1, 1] : [1.05, 0.85, 0.62]) : cloth ? [0.85, 1.0, 1.3] : /helmet|pouch|lambert/.test(m.name) ? [0.8, 0.9, 1.1] : [0.9, 0.95, 1.05];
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
  private bodyYaw = 0;
  private kick = 0;
  private flinch = 0;
  private flinchSide = 1;
  private lower = 0;
  private meleeT = 9;
  private readonly melee = [0, 0, 0, 0, 0, 0];
  private stab = false;
  private side = -1;
  private throwT = 1;
  private deadFor = -1;
  private protect = false;
  private enemy = false;
  private sun = true;
  private sunGun = '';
  private seen = true;
  private readonly renders: pc.RenderComponent[];
  private readonly fingers: [pc.Entity, pc.Quat][] = [];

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
    // Skinned bounds: generous box around the root so culling never pops a limb.
    for (const r of this.renders) r.customAabb = new pc.BoundingBox(new pc.Vec3(0, 1, 0), new pc.Vec3(1.6, 1.4, 1.6));
    this.eval = new pc.AnimEvaluator(new pc.DefaultAnimBinder(this.model));
    for (const c of CLIPS) {
      const clip = new pc.AnimClip(lib.tracks[team].get(c)!, 0, 1, true, c !== 'Death');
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
    if (!g) { g = this.lib.create(id); this.root.addChild(g.root); this.guns.set(id, g); }
    this.gun = g;
    g.root.enabled = this.deadFor < 0 && this.seen;
    this.lower = 1;
  }

  muzzle(out: pc.Vec3): pc.Vec3 {
    const g = this.gun;
    if (!g) return out.copy(this.root.getPosition());
    return g.root.getWorldTransform().transformPoint(out.set(...g.meta.muzzle), out);
  }

  onFire(): void { this.kick = 1; }
  onMelee(stab: boolean): void { this.side = this.meleeT > 0.9 ? 1 : -this.side; this.meleeT = 0; this.stab = stab; }
  onHit(): void { this.flinch = 1; this.flinchSide = Math.random() < 0.5 ? -1 : 1; }
  onThrow(): void { this.throwT = 0; }
  get dead(): boolean { return this.deadFor >= 0; }

  die(yaw: number): void {
    if (this.deadFor >= 0) return;
    this.deadFor = 0;
    this.bodyYaw = yaw;
    // The clip opens with a stagger on the spot, which reads as somebody still standing.
    this.clips.Death.time = DEATH_SKIP;
    if (this.gun) this.gun.root.enabled = false;
  }

  revive(): void {
    this.deadFor = -1;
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
    if (this.gun) this.gun.root.enabled = on && this.deadFor < 0;
    for (const r of this.renders) for (const mi of r.meshInstances) if (!mi.material?.name.startsWith('night_vis')) mi.visible = on;
  }
  get isSeen(): boolean { return this.seen; }

  /** Whether the sun reaches this soldier; the game decides from the map. */
  setSun(lit: boolean): void {
    const held = this.gun;
    if (lit !== this.sun) { this.sun = lit; setSunlit(this.renders, lit); }
    if (held && this.sunGun !== held.id + String(lit)) { this.sunGun = held.id + String(lit); setSunlit(held.root.findComponents('render') as pc.RenderComponent[], lit); }
  }

  destroy(): void { this.root.destroy(); }

  /** Move without a new pose, for the frames in between when far away. */
  place(p: { x: number; y: number; z: number; yaw: number }): void {
    this.root.setPosition(p.x, p.y, p.z);
    if (this.deadFor < 0) this.root.setEulerAngles(0, p.yaw, 0);
  }

  update(dt: number, p: CharacterPose): void {
    const dead = this.deadFor >= 0;
    if (dead) this.deadFor += dt;
    this.root.setPosition(p.x, p.y, p.z);
    this.root.setEulerAngles(0, dead ? this.bodyYaw : p.yaw, 0);

    // ---- legs
    const speed = Math.hypot(p.vx, p.vz), moving = speed > 12 && !dead;
    let dirYaw = 0, reverse = false;
    if (moving) {
      dirYaw = wrap((Math.atan2(-p.vx, -p.vz) * 180) / Math.PI - p.yaw);
      if (Math.abs(dirYaw) > 105) { dirYaw = wrap(dirYaw + 180); reverse = true; }
    }
    this.hipYaw += (dirYaw - this.hipYaw) * (1 - Math.exp(-dt * 12));
    let want: Clip = 'Idle';
    if (dead) want = 'Death';
    else if (!p.onGround) want = 'Air';
    else if (p.ducked) want = moving ? 'CrouchWalk' : 'CrouchIdle';
    else if (moving) want = speed < 105 ? 'Walk' : speed < 235 ? 'Run' : 'Sprint';
    const k = 1 - Math.exp(-dt * (want === 'Death' ? 18 : 11));
    let sum = 0;
    for (const c of CLIPS) {
      this.weight[c] += ((c === want ? 1 : 0) - this.weight[c]) * k;
      if (this.weight[c] < 0.004) this.weight[c] = 0;
      const clip = this.clips[c], w = this.weight[c];
      sum += w;
      // The evaluator blends clips in order, so convert to running weights.
      clip.blendWeight = w > 0 ? w / sum : 0;
      const s = STRIDE[c];
      clip.speed = s ? Math.max(0.5, Math.min(1.7, speed / s)) * (reverse ? -1 : 1) : c === 'Death' ? 1.9 : 1;
    }
    this.eval.update(dt);
    if (dead) return;

    const B = this.bones;
    turn(B.Hips, UP, this.hipYaw);
    // ---- torso: undo the hip turn, stand bladed to the target, bend with pitch
    const long = !!this.gun && WEAPONS[this.gun.id].slot === 0;
    const blade = long ? -32 : -8;
    this.flinch *= Math.exp(-dt * 9);
    this.meleeT += dt;
    play(slotOf(this.gun) !== 2 ? null : this.stab ? BODY_STAB : this.side > 0 ? BODY_SLASH_L : BODY_SLASH_R, this.meleeT, STILL, this.melee);
    const twist = -this.melee[0] * 2.2;
    const yr = (p.yaw * Math.PI) / 180;
    right.set(Math.cos(yr), 0, -Math.sin(yr));
    const lean = this.weight.Run * 6 + this.weight.Sprint * 10;
    for (const s of SPINE) {
      turn(B[s], UP, (blade - this.hipYaw + twist) / 3);
      turn(B[s], right, p.pitch * 0.2 + lean / 3 + this.flinch * 4);
      turn(B[s], UP, this.flinch * 5 * this.flinchSide);
    }
    aim.setFromEulerAngles(p.pitch, p.yaw, 0);
    // Head looks where the player looks, tucked to the stock.
    turn(B.Neck, UP, -(blade + twist) * 0.5);
    turn(B.Head, UP, -(blade + twist) * 0.5);
    turn(B.Head, right, p.pitch * 0.35 - lean);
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
    if (p.reloading && g.meta.mag) { off.set(...g.meta.mag); off.y -= 2 + 2.5 * Math.sin(performance.now() * 0.009); }
    else off.set(...g.meta.hold);
    g.root.getWorldTransform().transformPoint(off, tgt);
    pole.set(-right.x * 0.6, -0.9, -right.z * 0.6);
    solveArm(B.LeftArm, B.LeftForeArm, B.LeftHand, place(tgt, this.rotL, this.gripL), pole, qh, this.restL);
  }
}

const DEATH_SKIP = 0.35;
/** How far a wrist bends, degrees. */
const MAX_BEND = 45;
const STILL = [0, 0, 0, 0, 0, 0], slotOf = (g: WeaponModel | null): number => (g ? WEAPONS[g.id].slot : -1);
const UP = new pc.Vec3(0, 1, 0), SPINE = ['Spine', 'Spine1', 'Spine2'] as const;
const right = new pc.Vec3(), off = new pc.Vec3(), pos = new pc.Vec3(), tgt = new pc.Vec3(), pole = new pc.Vec3(), v = new pc.Vec3();
const aim = new pc.Quat(), rot = new pc.Quat(), qh = new pc.Quat(), qt = new pc.Quat(), qr = new pc.Quat();
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Rotate a bone about a world axis through its own joint. */
function turn(b: pc.Entity, axis: pc.Vec3, deg: number): void {
  if (Math.abs(deg) < 0.01) return;
  qt.setFromAxisAngle(axis, deg);
  b.setRotation(qr.mul2(qt, b.getRotation()));
}
