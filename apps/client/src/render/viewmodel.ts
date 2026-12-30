import * as pc from 'playcanvas';
import { gridLit, type LightGrid, Lit } from './light-grid.ts';
import { pinUnlit } from './lightmap.ts';
import { WEAPONS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import { angleOf, between } from './ik.ts';
import { type ArmKey, AWAY, DRAWS, KNIFE_DRAW, KNIFE_FROM, SLASH_L, SLASH_R, STAB, STREAK, THROWS, play, track } from './viewmodel-anim.ts';
import { SHEET, TILE, fxMaterial } from './fx-textures.ts';
import { QuadBatch } from './quad-batch.ts';
import { loadTexture } from './textures.ts';
import { loadContainer, type WeaponLibrary, type WeaponModel } from './weapon-models.ts';

interface Pose {
  /** Grip position and rotation relative to the eye (inches, degrees). */
  pos: [number, number, number];
  rot: [number, number, number];
  /** Where the forearms run to from the wrists, beside or below the camera. */
  armR?: [number, number, number];
  armL?: [number, number, number];
}

const POSES: Record<string, Pose> = {
  rifle: { pos: [6.2, -9.7, -16.4], rot: [1.8, 5, -2] },
  awp: { pos: [6.5, -9.9, -16.6], rot: [1.6, 4.4, -2] },
  smg: { pos: [6, -10.4, -17], rot: [2, 5, -2] },
  pistol: { pos: [4.7, -8.7, -19], rot: [2.4, 5, 0], armR: [13, -24, 4], armL: [-13, -26, -3] },
  knife: { pos: [0, 0, 0], rot: [0, 0, 0] }, // placed by its arm
  nade: { pos: [7.3, -8.5, -19], rot: [6, 8, 6], armR: [14, -24, 4] },
  c4: { pos: [0, -8, -20], rot: [0, 0, 0], armR: [14, -24, 4] },
};

/**
 * How a gun moves when it fires: furthest travel back and up (inches), muzzle climb, sideways turn and tilt (degrees),
 * then how fast it swings back and how soon that dies down.
 */
interface Recoil { back: number; up: number; climb: number; turn: number; tilt: number; hz: number; damp: number; flash: number }
const RECOIL: Partial<Record<WeaponId, Recoil>> = {
  ak47: { back: 3.1, up: 0.3, climb: 2.7, turn: 1.2, tilt: 3.2, hz: 6.2, damp: 0.5, flash: 9 },
  m4a1: { back: 2.3, up: 0.2, climb: 1.9, turn: 0.85, tilt: 2.2, hz: 7.2, damp: 0.52, flash: 7.6 },
  mp5: { back: 1.5, up: 0.12, climb: 1.2, turn: 0.75, tilt: 1.6, hz: 8.2, damp: 0.55, flash: 6 },
  awp: { back: 6.6, up: 1, climb: 9.5, turn: 1.2, tilt: 3.6, hz: 2.7, damp: 0.55, flash: 14 },
  glock: { back: 1.7, up: 0.35, climb: 7.5, turn: 1, tilt: 2, hz: 6, damp: 0.5, flash: 5.6 },
  usp: { back: 1.9, up: 0.4, climb: 8.5, turn: 1, tilt: 2, hz: 5.6, damp: 0.5, flash: 5.6 },
  deagle: { back: 3.4, up: 0.9, climb: 17, turn: 2, tilt: 4, hz: 3.9, damp: 0.5, flash: 9.5 },
};
const poseOf = (id: WeaponId): Pose => {
  const d = WEAPONS[id];
  return POSES[id === 'awp' ? 'awp' : id === 'mp5' ? 'smg' : d.slot === 0 ? 'rifle' : d.slot === 1 ? 'pistol' : d.slot === 2 ? 'knife' : d.slot === 3 ? 'nade' : 'c4'];
};

/** The view model is drawn at this scale so it stays inside the player hull and never pokes through walls. */
const VM_SCALE = 0.2;
/** Size of the arms next to the weapons. Same as SCALE in tools/assets/fit_hands.py. */
const ARM_SCALE = 0.92;
/** Forearms point from the wrist at these places. Well below the camera, so that only a short sleeve is in view. */
const SHOULDER_R = new pc.Vec3(13, -24, 7), SHOULDER_L = new pc.Vec3(-13, -25, -5);
/** Degrees a wrist bends: freely up to the first, never past the second. Beyond that the elbow moves instead. */
const BEND_FREE = 18, BEND_MAX = 40;
/** How long a muzzle flash shows, seconds. */
const FLASH = 0.045;
/**
 * The world is seen through a very wide lens, which stretches things close to the eye. The gun gets a longer one:
 * everything in its space is this much wider and taller, and stands further away.
 */
const LENS = 1.3;

/** A weight on a spring. Steps of fixed length inside, so it moves the same at 30 and at 240 frames a second. */
class Spring {
  x = 0;
  private v = 0;
  private k = 0;
  private c = 0;
  tune(hz: number, damp: number): void { const w = 2 * Math.PI * hz; this.k = w * w; this.c = 2 * damp * w; }
  /** Push it so that it travels about `far` before it turns back. */
  push(far: number): void { this.v += far * Math.sqrt(this.k) * 2; }
  step(dt: number): number {
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (-this.k * this.x - this.c * this.v) * h; this.x += this.v * h; }
    return this.x;
  }
  rest(): void { this.x = this.v = 0; }
}

const BONES = ['palm', ...['point', 'middle', 'ring', 'pink', 'thumb'].flatMap((f) => [1, 2, 3].map((i) => f + i))];
interface PoseJson { pos: number[]; rot: number[]; fingers: Record<string, number[]> }
/** characters/hands.json, fitted to the weapon meshes by tools/assets/fit_hands.py: weapon, or weapon:action, to hands. */
type HandsJson = Record<string, { R?: PoseJson; L?: PoseJson }>;

/** Wrist in weapon space plus the local rotation of every finger bone. */
class HandPose {
  readonly pos = new pc.Vec3();
  readonly rot = new pc.Quat();
  readonly fingers = BONES.map(() => new pc.Quat());

  static from(j: PoseJson): HandPose {
    const p = new HandPose();
    p.pos.set(j.pos[0], j.pos[1], j.pos[2]);
    p.rot.set(j.rot[0], j.rot[1], j.rot[2], j.rot[3]);
    BONES.forEach((b, i) => { const q = j.fingers[b]; p.fingers[i].set(q[0], q[1], q[2], q[3]); });
    return p;
  }

  copy(o: HandPose): this {
    this.pos.copy(o.pos); this.rot.copy(o.rot);
    this.fingers.forEach((q, i) => q.copy(o.fingers[i]));
    return this;
  }

  /** Move towards another pose, itself shifted by (0, dy, dz) with the part it holds. */
  mix(o: HandPose | undefined, w: number, dy = 0, dz = 0): this {
    if (!o || w <= 0) return this;
    this.pos.lerp(this.pos, tmp.set(o.pos.x, o.pos.y + dy, o.pos.z + dz), w);
    this.rot.slerp(this.rot, o.rot, w);
    this.fingers.forEach((q, i) => q.slerp(q, o.fingers[i], w));
    return this;
  }
}

interface Arm {
  upper: pc.Entity; lower: pc.Entity; hand: pc.Entity; fingers: pc.Entity[];
  /** Bind pose: child offsets, and child rotation relative to its parent, inverted. */
  l1: pc.Vec3; l2: pc.Vec3; lowerInv: pc.Quat; handInv: pc.Quat;
  pose: HandPose;
}

/**
 * First-person weapon and arms. Every weapon has its own hand poses, fitted finger by finger to its mesh.
 * Hands ride on the gun, so recoil, reloads and bolt work move gun and arms together.
 */
export class ViewModel {
  readonly layer: pc.Layer;
  private readonly space = new pc.Entity('viewmodel-space');
  private readonly root = new pc.Entity('viewmodel');
  private readonly guns = new Map<WeaponId, WeaponModel>();
  private readonly armsRoot: pc.Entity;
  private readonly skins: Record<'T' | 'CT', pc.Texture>;
  private readonly poses = new Map<string, { R?: HandPose; L?: HandPose }>();
  private readonly left: Arm;
  private readonly right: Arm;
  private readonly light = new pc.Entity('vm-light');
  private readonly lit = new Lit();
  private readonly casings: { e: pc.Entity; vel: pc.Vec3; spin: pc.Vec3; life: number }[] = [];
  private casing = 0;
  private cur: WeaponModel | null = null;
  private hidden = false;
  private fireAt = -10;
  private reloadAt = -10;
  private reloadDur = 1;
  private deployAt = -10;
  private meleeAt = -10;
  private stab = false;
  /** The knife arm now, and as it was when the last attack began. See ArmKey. */
  private readonly knifeArm = [...KNIFE_FROM];
  private meleeFrom = [...KNIFE_FROM];
  private side = 1;
  /** The weapon asked for while the old one is still going down, and when that began. */
  private next: WeaponId | null = null;
  private awayAt = -10;
  private readonly drawOff = [0, 0, 0, 0, 0, 0];
  private drawWas = 0;
  private cycleWas = 0;
  private shot = 0;
  /** Grows while the trigger is held: the gun is pushed back and starts to shake. */
  private heat = 0;
  /** Called when a hand works the slide or bolt: after drawing the gun, and between shots of the AWP. */
  onRack: (() => void) | null = null;
  private pinAt = -10;
  private throwAt = -10;
  private inspectAt = -10;
  private landAt = -10;
  private landAmp = 0;
  private bob = 0;
  private swayX = 0;
  private swayY = 0;
  private strafe = 0;
  private readonly back = new Spring();
  private readonly up = new Spring();
  private readonly climb = new Spring();
  private readonly turn = new Spring();
  private readonly tilt = new Spring();
  private readonly springs = [this.back, this.up, this.climb, this.turn, this.tilt];
  /** Muzzle fire, in front of the gun: size, shape and turn of the last one. */
  private readonly fire: QuadBatch;
  private readonly camera: pc.Entity;
  private flashSize = 1;
  private flashPick = 0;
  private flashTurn = 0;
  private grounded = true;
  private reloadWas = 0;
  /** Nothing left in the magazine: the slide stays back. Set by the game. */
  empty = false;
  private busy = 0;

  static async load(app: pc.AppBase, camera: pc.Entity, lib: WeaponLibrary, base: string): Promise<ViewModel> {
    const texture = (team: string) => loadTexture(app.graphicsDevice, `${base}/characters/arms_${team}.jpg`, 'color', false);
    const [arms, hands, T, CT] = await Promise.all([
      loadContainer(app, `${base}/characters/arms.glb`),
      fetch(`${base}/characters/hands.json`).then((r) => r.json() as Promise<HandsJson>),
      texture('t'), texture('ct'),
    ]);
    // Matt cloth and glove leather instead of the glossy finish in the file.
    for (const a of (arms as unknown as { materials: pc.Asset[] }).materials) {
      const m = a.resource as pc.StandardMaterial;
      m.gloss *= 0.45;
      if (m.glossInvert) m.gloss = 0.85;
      m.glossMap = null;
      m.metalnessMap = null;
      m.metalness = 0;
      gridLit(app.graphicsDevice, m);
    }
    return new ViewModel(app, camera, lib, arms, hands, { T, CT });
  }

  private constructor(app: pc.AppBase, camera: pc.Entity, lib: WeaponLibrary, arms: pc.ContainerResource, hands: HandsJson, skins: Record<'T' | 'CT', pc.Texture>) {
    this.skins = skins;
    this.layer = new pc.Layer({ name: 'ViewModel' });
    app.scene.layers.insert(this.layer, app.scene.layers.getTransparentIndex(app.scene.layers.getLayerById(pc.LAYERID_UI)!));
    const cam = camera.camera!, L = [this.layer.id];
    cam.layers = [...cam.layers, this.layer.id];
    this.space.setLocalScale(VM_SCALE, VM_SCALE, VM_SCALE);
    camera.addChild(this.space);
    this.space.addChild(this.root);

    for (const id of Object.keys(WEAPONS) as WeaponId[]) {
      const g = lib.create(id, L);
      g.root.enabled = false;
      this.root.addChild(g.root);
      this.guns.set(id, g);
    }

    this.armsRoot = arms.instantiateRenderEntity({ castShadows: false, receiveShadows: false });
    for (const r of this.armsRoot.findComponents('render') as pc.RenderComponent[]) {
      r.layers = L;
      // Bones are far from the bind pose: never cull by the bind-pose bounds.
      for (const mi of r.meshInstances) mi.cull = false;
    }
    this.space.addChild(this.armsRoot);
    const bone = (n: string) => this.armsRoot.findByName(n) as pc.Entity;
    for (const [k, h] of Object.entries(hands)) this.poses.set(k, { R: h.R && HandPose.from(h.R), L: h.L && HandPose.from(h.L) });
    this.armsRoot.setLocalScale(ARM_SCALE, ARM_SCALE, ARM_SCALE);
    const arm = (s: 'L' | 'R'): Arm => {
      const upper = bone(`${s}_arm`), lower = bone(`${s}_elbow`), hand = bone(`${s}_wrist`);
      return {
        upper, lower, hand, fingers: BONES.map((b) => bone(`${s}_${b}`)), pose: new HandPose(),
        l1: lower.getLocalPosition().clone(), l2: hand.getLocalPosition().clone(),
        lowerInv: lower.getLocalRotation().clone().invert(), handInv: hand.getLocalRotation().clone().invert(),
      };
    };
    this.left = arm('L');
    this.right = arm('R');

    this.fire = new QuadBatch(app, 'vm-flash', 64, fxMaterial(app.graphicsDevice, true), 200, L);
    this.camera = camera;
    this.light.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.7, 0.4), intensity: 1.8, range: 380, castShadows: false, affectDynamic: true, affectLightmapped: true, layers: [this.layer.id] });
    this.light.setLocalPosition(1, -0.6, -8);
    this.light.enabled = false;
    camera.addChild(this.light);

    const brass = new pc.StandardMaterial();
    brass.diffuse = new pc.Color(0.8, 0.56, 0.22);
    brass.useMetalness = true;
    brass.metalness = 1;
    brass.gloss = 0.75;
    gridLit(app.graphicsDevice, brass);
    for (let i = 0; i < 12; i++) {
      const e = new pc.Entity('casing');
      e.addComponent('render', { type: 'cylinder', material: brass, castShadows: false, layers: L });
      e.enabled = false;
      this.space.addChild(e);
      this.casings.push({ e, vel: new pc.Vec3(), spin: new pc.Vec3(), life: 0 });
    }
    this.lit.bind(this.space);
  }

  get layerId(): number { return this.layer.id; }

  setWeapon(id: WeaponId, now: number): void {
    if ((this.next ?? this.cur?.id) === id) return;
    // Back to the one that was going down.
    if (this.cur?.id === id) { this.next = null; this.redeploy(now); return; }
    if (!this.cur || this.hidden) { this.swap(id, now); return; }
    if (!this.next) this.awayAt = now;
    this.next = id;
  }

  private swap(id: WeaponId, now: number): void {
    if (this.cur) this.cur.root.enabled = false;
    this.next = null;
    this.cur = this.guns.get(id)!;
    this.cur.root.enabled = !this.hidden;
    this.redeploy(now);
  }

  /** Play the draw animation (also used when the next grenade comes to hand). */
  redeploy(now: number): void {
    this.deployAt = now;
    this.drawWas = 0;
    this.heat = 0;
    this.reloadAt = this.pinAt = this.throwAt = this.inspectAt = this.fireAt = this.meleeAt = -10;
    const r = RECOIL[this.cur!.id];
    for (const q of this.springs) { q.rest(); q.tune(r?.hz ?? 6, r?.damp ?? 0.7); }
  }

  /** Sleeves and gloves of the player's side. */
  setTeam(team: 'T' | 'CT'): void {
    const map = this.skins[team];
    for (const r of this.armsRoot.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) {
      const m = mi.material as pc.StandardMaterial;
      if (m.diffuseMap === map) continue;
      m.diffuseMap = map;
      m.update();
    }
  }

  /** Arms and gun take the light of the place where the player stands. `k` is the share of the way to it. */
  setLight(grid: LightGrid, x: number, y: number, z: number, sun: boolean, k: number): void { this.lit.follow(grid, x, y, z, sun, k); }

  setHidden(h: boolean): void {
    if (h === this.hidden) return;
    this.hidden = h;
    this.space.enabled = !h;
    if (this.cur) this.cur.root.enabled = !h;
  }

  /** Loading screen only: hold the flash, its light and one casing in view so their shaders are built before the first shot. */
  prime(): void {
    this.light.enabled = true;
    const p = this.space.getPosition(), f = this.space.forward;
    this.fire.begin();
    this.fire.add(p.x + f.x * 5, p.y + f.y * 5, p.z + f.z * 5, 1, 0, 0, 0, 1, 0, SHEET.burst[0], 1, 1, 1, 1);
    this.fire.end();
    const c = this.casings[0].e;
    c.enabled = true;
    c.setLocalPosition(0, 0, -30);
    c.setLocalScale(0.4, 1, 0.4);
  }
  primed(): void { this.fire.entity.enabled = this.light.enabled = this.casings[0].e.enabled = false; }

  onFire(now: number): void {
    const g = this.cur!, r = RECOIL[g.id];
    this.fireAt = now;
    this.inspectAt = -10;
    if (!r) return;
    // Always back and up; sideways in a fixed order, so that a burst rattles instead of drifting off.
    const some = () => 0.88 + Math.random() * 0.24, way = THROWS[this.shot++ % THROWS.length];
    this.back.push(r.back * some());
    this.up.push(r.up * some());
    this.climb.push(r.climb * some());
    this.turn.push(r.turn * way[0] * some());
    this.tilt.push(r.tilt * way[1] * some());
    this.heat = Math.min(1, this.heat + 0.16);
    this.flashPick = Math.floor(Math.random() * 4);
    this.flashTurn = Math.random() * 6.28;
    this.flashSize = r.flash * (0.85 + Math.random() * 0.35);
    this.light.enabled = !this.hidden;
    if (g.id !== 'awp') this.eject(g);
  }

  /** The muzzle as a point in the world, at the distance the gun seems to have: the model itself is drawn small and near. */
  muzzleAt(out: pc.Vec3): pc.Vec3 {
    const eye = this.space.getPosition();
    if (!this.cur) return out.copy(eye);
    this.cur.root.getWorldTransform().transformPoint(out.set(...this.cur.meta.muzzle), out);
    return out.sub(eye).mulScalar(1 / VM_SCALE).add(eye);
  }

  onMelee(now: number, stab: boolean): void {
    // Start from wherever the last swing has got to.
    this.meleeFrom = [...this.knifeArm];
    // Combos alternate; a fresh attack comes from the right.
    this.side = stab ? -1 : now - this.meleeAt > 0.9 ? 1 : -this.side;
    this.meleeAt = now; this.stab = stab; this.inspectAt = -10;
  }
  /** The blade met something: it is stopped short and jarred. */
  onMeleeHit(): void { this.back.push(this.stab ? 2.2 : 1.1); this.tilt.push(-this.side * 9); this.turn.push(-this.side * 6); }
  onReload(now: number, duration: number): void { this.reloadAt = now; this.reloadDur = duration; this.inspectAt = -10; }
  cancelReload(): void { this.reloadAt = -10; }
  onPin(now: number): void { this.pinAt = now; this.inspectAt = -10; }
  onThrow(now: number): void { this.throwAt = now; this.pinAt = -10; }
  inspect(now: number): void { if (now - this.reloadAt > this.reloadDur && now - this.inspectAt > 2.8) this.inspectAt = now; }

  look(dyaw: number, dpitch: number, dt: number): void {
    if (dt <= 0) return;
    const k = 1 - Math.exp(-dt * 10);
    this.swayX += (clamp((dyaw / dt) * 0.007, 3.2) - this.swayX) * k;
    this.swayY += (clamp((dpitch / dt) * 0.006, 2.4) - this.swayY) * k;
  }

  land(now: number, speed: number): void { this.landAt = now; this.landAmp = Math.min(1, speed / 450); }

  private eject(g: WeaponModel): void {
    if (!g.meta.eject) return;
    const c = this.casings[this.casing++ % this.casings.length];
    const w = g.root.getWorldTransform().transformPoint(new pc.Vec3(...g.meta.eject));
    c.e.setLocalPosition(this.space.getWorldTransform().clone().invert().transformPoint(w));
    c.e.setLocalEulerAngles(90, 0, 0);
    const pistol = WEAPONS[g.id].slot === 1 || g.id === 'mp5';
    c.e.setLocalScale(0.17, pistol ? 0.34 : 0.66, 0.17);
    c.vel.set(80 + Math.random() * 40, 50 + Math.random() * 35, 14 + Math.random() * 22);
    c.spin.set(Math.random() * 900, Math.random() * 500, 500 + Math.random() * 700);
    c.life = 0.7;
    c.e.enabled = true;
  }

  /** `strafe` is sideways speed / 250, `busy` true while planting or defusing. */
  update(dt: number, now: number, speed: number, strafe: number, onGround: boolean, busy: boolean): void {
    for (const c of this.casings) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) { c.e.enabled = false; continue; }
      c.vel.y -= 420 * dt;
      c.e.translateLocal(0, 0, 0);
      const p = c.e.getLocalPosition();
      c.e.setLocalPosition(p.x + c.vel.x * dt, p.y + c.vel.y * dt, p.z + c.vel.z * dt);
      c.e.rotateLocal(c.spin.x * dt, c.spin.y * dt, c.spin.z * dt);
    }
    if (this.next && now - this.awayAt >= (now - this.throwAt < THROW ? THROW : AWAY)) this.swap(this.next, now - AWAY);
    // The next grenade of the same kind comes up once the last has left the hand.
    if (!this.next && this.throwAt > 0 && now - this.throwAt >= THROW) this.redeploy(now);
    const g = this.cur;
    const kt = now - this.fireAt;
    if (kt > FLASH) this.light.enabled = false;
    this.fire.entity.enabled = false;
    if (!g || this.hidden) return;
    // Hands are worked out with even scale; the lens goes on at the end.
    this.space.setLocalScale(VM_SCALE, VM_SCALE, VM_SCALE);
    const pose = poseOf(g.id), def = WEAPONS[g.id], M = g.meta;
    let [px, py, pz] = pose.pos, [rx, ry, rz] = pose.rot;

    this.heat *= Math.exp(-dt * 5);
    const shake = this.heat;
    pz += this.back.step(dt) + shake * 1.1;
    px += Math.sin(now * 83) * 0.1 * shake; py += Math.sin(now * 71 + 1) * 0.09 * shake;
    py += this.up.step(dt);
    rx += this.climb.step(dt);
    ry += this.turn.step(dt);
    rz += this.tilt.step(dt);
    // The gun lags behind the body when it leaves the ground.
    if (!onGround && this.grounded) this.climb.push(-1.6);
    this.grounded = onGround;

    this.strafe += (clamp(strafe, 1) - this.strafe) * (1 - Math.exp(-dt * 8));
    ry += this.swayX; rx += this.swayY;
    px += this.swayX * 0.14; py -= this.swayY * 0.12;
    rz -= this.strafe * 2.2; px -= this.strafe * 0.25;
    const lt = (now - this.landAt) / 0.38;
    if (lt >= 0 && lt < 1) { py -= Math.sin(lt * Math.PI) * 2.6 * this.landAmp; rx -= Math.sin(lt * Math.PI) * 3 * this.landAmp; }
    const sp = onGround ? Math.min(1, speed / 250) : 0;
    this.bob += dt * (sp > 0.05 ? 6 + 5.5 * sp : 1.5);
    px += Math.sin(this.bob) * 0.42 * sp;
    py += -Math.abs(Math.cos(this.bob)) * 0.36 * sp + Math.sin(now * 1.5) * 0.05;
    pz += sp * 0.6;

    const draw = DRAWS[g.id], dn = now - this.deployAt, dr = this.drawOff;
    play(draw.keys, dn, draw.from, dr);
    px += dr[0]; py += dr[1]; pz += dr[2]; rx += dr[3]; ry += dr[4]; rz += dr[5];
    if (this.next) { const a = Math.min(1, (now - this.awayAt) / AWAY) ** 1.6; if (now - this.throwAt > THROW) { px += a * 3; py -= a * 12; rx -= a * 26; rz += a * 16; } }
    this.busy += ((busy ? 1 : 0) - this.busy) * (1 - Math.exp(-dt * 9));
    if (g.id !== 'c4') { py -= this.busy * 12; rx -= this.busy * 25; }

    // Hands in weapon space; animations below blend them to other poses.
    const hold = this.poses.get(g.id)!, L = this.left.pose, R = this.right.pose;
    R.copy(hold.R!);
    if (hold.L) L.copy(hold.L);
    let lift = 0, bolt = 0, magY = 0, magOn = true, leftOut = !hold.L;

    if (def.model.kind !== 'melee' && def.magSize && g.id !== 'awp') bolt = kt < 0.014 ? kt / 0.014 : 1 - smooth(clamp01((kt - 0.014) / 0.06));
    // These lock open on the last round.
    const locks = def.slot === 1 || g.id === 'm4a1';
    if (locks && this.empty) bolt = 1;
    // The trigger finger pulls and lets go.
    if (RECOIL[g.id]) { const w = 0.4 * Math.exp(-kt / 0.045); if (w > 0.01) for (const f of [2, 3]) R.fingers[f].slerp(R.fingers[f], R.fingers[f + 3], w); }
    const cock = draw.work ? (dn - draw.work[0]) / (draw.work[1] - draw.work[0]) : -1, cockWas = this.drawWas;
    this.drawWas = cock;
    const cycle = g.id === 'awp' && kt > 0.22 && kt < 1.3 ? (kt - 0.22) / 1.08 : -1, boltT = g.id !== 'awp' ? -1 : cycle > 0 ? cycle : cock;
    if ((cockWas < 0.42 && cock >= 0.42 && cock < 0.9) || (this.cycleWas < 0.32 && cycle >= 0.32 && cycle < 0.9)) this.onRack?.();
    this.cycleWas = cycle;
    if (boltT > 0 && boltT < 1) {
      // Right hand works the bolt: up, back, forward, down.
      const t = boltT, w = plateau(t, 0.16, 0.84);
      bolt = plateau(clamp01((t - 0.22) / 0.56), 0.35, 0.6);
      R.mix(this.poses.get('awp:bolt')?.R, w, 0.4 * w, bolt * M.travel!);
      rz += w * 9; ry += w * 3; py -= w * 0.8;
      if (t > 0.45 && kt < 1.3 && !this.ejected) { this.ejected = true; this.eject(g); }
    } else this.ejected = false;

    if (cock > 0 && cock < 1 && g.id !== 'awp') {
      bolt = Math.max(bolt, this.rack(g, L, cock, locks && this.empty));
      // Slammed back, then let go.
      if (cockWas < 0.44 && cock >= 0.44) { this.back.push(0.9); this.climb.push(2.4); }
      if (cockWas < 0.62 && cock >= 0.62) { this.back.push(-0.9); this.climb.push(-2.6); this.tilt.push(1.6); }
    }

    const rt = (now - this.reloadAt) / this.reloadDur, was = this.reloadWas;
    this.reloadWas = rt;
    // The gun takes the knock of the magazine going home, and of the bolt.
    if (was < 0.56 && rt >= 0.56 && rt < 0.7) { this.up.push(0.55); this.climb.push(1.8); this.tilt.push(-1.4); }
    if (g.id !== 'awp' && was < 0.84 && rt >= 0.84 && rt < 0.95) { this.back.push(-0.6); this.climb.push(-1.2); }
    if (rt >= 0 && rt < 1 && M.mag) {
      const tilt = plateau(rt, 0.14, 0.86), pistol = def.slot === 1;
      rz += tilt * (pistol ? -20 : 20); rx += tilt * (pistol ? 14 : 9); py += tilt * (pistol ? 1.6 : 3.4); px -= tilt * 1.2;
      const drop = (t: number) => (t < 0.2 ? 0 : t < 0.36 ? easeIn((t - 0.2) / 0.16) : t < 0.42 ? 1 : t < 0.56 ? 1 - easeOut((t - 0.42) / 0.14) : 0);
      magY = -drop(rt) * 13;
      magOn = !(rt > 0.36 && rt < 0.42);
      L.mix(this.poses.get(`${g.id}:mag`)?.L, smooth(clamp01((rt - 0.05) / 0.13)) * (1 - smooth(clamp01((rt - 0.6) / 0.14))), magY);
      if (rt > 0.54 && rt < 0.62) lift = Math.sin(((rt - 0.54) / 0.08) * Math.PI) * 0.7; // mag seats
      if (M.rack && M.travel !== undefined && rt > 0.6 && rt < 0.92) {
        const t = (rt - 0.6) / 0.32;
        bolt = this.rack(g, L, t, locks && this.empty);
        rz -= plateau(t, 0.3, 0.75) * (pistol ? 0 : 14);
      }
    }
    py += lift;

    const it = (now - this.inspectAt) / 2.8;
    if (it >= 0 && it < 1 && g.id !== 'knife') {
      const w = plateau(it, 0.16, 0.86), s = Math.sin(it * Math.PI * 2);
      ry += w * (34 + s * 22); rz += w * (22 + s * 28); px -= w * 2.6; py += w * 2; pz -= w * 1.5;
    }

    const mt = now - this.meleeAt, cut = g.id === 'knife' ? (this.stab ? STAB : this.side > 0 ? SLASH_L : SLASH_R) : null, ka = this.knifeArm;
    if (cut) {
      if (mt < cut[cut.length - 1][0]) track(cut, mt, this.meleeFrom, ka); else track(KNIFE_DRAW, dn, KNIFE_FROM, ka);
      // Looking it over: closer, with one side of the blade and then the other.
      if (it >= 0 && it < 1) { const w = plateau(it, 0.2, 0.82); ka[0] -= w * 3; ka[1] += w * 2.4; ka[6] += w * Math.sin(it * Math.PI * 2) * 62; ka[7] -= w * 16; }
    }

    if (def.model.kind === 'grenade') {
      const pin = clamp01((now - this.pinAt) / 0.22);
      if (this.pinAt > 0) {
        leftOut = pin >= 1;
        L.copy(this.poses.get(`${g.id}:pin`)!.L!);
        L.pos.x -= pin * 5; L.pos.y += pin * 1.5;
        px += pin * 1.6; py += pin * 3; pz += pin * 3.5; rx += pin * 24;
      }
      const tt = (now - this.throwAt) / THROW;
      if (tt >= 0 && tt < 1) { const s = easeOut(tt); px += 1.6 - s * 6; py += 3 - s * 9; pz += 3.5 - s * 12; rx += 24 - s * 90; }
      g.root.enabled = !(tt > 0.35 && this.throwAt > 0);
    }
    if (g.id === 'c4' && this.busy > 0.05) { py += this.busy * 1.8; const tap = Math.sin(now * 13); L.mix(this.poses.get('c4:tap')?.L, this.busy, Math.max(0, tap) * 0.8); L.pos.x += Math.sin(now * 5) * 0.7 * this.busy; }

    if (g.bolt && M.travel) g.bolt.setLocalPosition(0, 0, bolt * M.travel);
    if (g.mag) { g.mag.setLocalPosition(0, magY, 0); g.mag.enabled = magOn; }
    this.root.setLocalPosition(px, py, pz);
    this.root.setLocalEulerAngles(rx, ry, rz);

    if (g.id === 'knife') {
      this.knifeOff.set(px, py, pz);
      this.knifeSway.setFromEulerAngles(rx, ry, rz);
      this.fist(this.right, ka, this.knifeOff, this.knifeSway);
      this.root.setLocalRotation(this.knifeIn(R, hold.R!, v1));
      this.root.setLocalPosition(v1);
      this.place(this.right, this.behind, this.space);
    } else this.place(this.right, pose.armR ? v1.set(...pose.armR) : SHOULDER_R);
    // An idle left arm waits behind the eye, whatever the weapon does.
    if (leftOut) { L.copy(this.poses.get('usp')!.L!).pos.set(-14, -30, 12); this.place(this.left, v1.set(-14, -44, 16), this.space); }
    else this.place(this.left, pose.armL ? v1.set(...pose.armL) : SHOULDER_L);
    this.space.setLocalScale(VM_SCALE * LENS, VM_SCALE * LENS, VM_SCALE);
    if (kt <= FLASH && RECOIL[g.id]) this.drawFire(g, kt);
    if (cut) this.drawStreak(cut, mt, px, py, pz);
  }

  /** The left hand pulls slide or handle back and lets it fly. `t` runs from 0 to 1; returns how far it is open. */
  private rack(g: WeaponModel, L: HandPose, t: number, open: boolean): number {
    const travel = g.meta.travel ?? 0, pull = plateau(clamp01((t - 0.32) / 0.38), 0.6, 0.72), pose = this.poses.get(`${g.id}:rack`)?.L;
    L.mix(pose, plateau(t, 0.3, 0.75), 0, (open ? Math.max(pull, t < 0.62 ? 0.8 : 0) : pull) * (travel || 1.6));
    return open && t < 0.6 ? 1 : pull;
  }

  /** Where the blade has just been, as thin slices that fade with age. */
  private drawStreak(cut: readonly ArmKey[], t: number, px: number, py: number, pz: number): void {
    const [from, to] = this.stab ? STREAK.stab : STREAK.slash, STEP = 0.003, N = 20;
    if (t < from || t > to + N * STEP) return;
    const q = this.fire, W = this.space.getWorldTransform(), o = this.streakArm, hold = this.poses.get('knife')!.R!, P = this.right.pose;
    this.knifeOff.set(px, py, pz);
    let have = false;
    q.begin();
    for (let i = 0; i <= N; i++) {
      const at = t - i * STEP;
      if (at > to) continue;
      if (at < from) break;
      track(cut, at, this.meleeFrom, o);
      this.fist(this.right, o, this.knifeOff, this.knifeSway);
      const turn = this.knifeIn(P, hold, v1);
      m4.setTRS(v1, turn, pc.Vec3.ONE);
      W.transformPoint(m4.transformPoint(BLADE_TIP, tipB), tipB);
      W.transformPoint(m4.transformPoint(BLADE_ROOT, rootB), rootB);
      if (have) {
        q.corners(rootA, tipA, tipB, rootB, TILE.streak, 0.85, 0.92, 1, 0.21 * (1 - i / N) ** 1.4);
      }
      tipA.copy(tipB); rootA.copy(rootB);
      have = true;
    }
    q.end();
  }
  private readonly streakArm = [0, 0, 0, 0, 0, 0, 0, 0];
  private readonly knifeOff = new pc.Vec3();
  private readonly knifeSway = new pc.Quat();
  /** Set by `fist`: a point well behind the elbow, for `place`. */
  private readonly behind = new pc.Vec3();

  /** Three layers that change from frame to frame: a tongue along the barrel, the burst facing the eye, and its glow. */
  private drawFire(g: WeaponModel, kt: number): void {
    const M = g.root.getWorldTransform(), at = M.transformPoint(v1.set(...(g.meta.muzzle as [number, number, number])), v1), out = M.transformVector(tmp.set(0, 0, -1), tmp).normalize();
    const age = kt / FLASH, frame = this.flashPick + Math.floor(age * 3), s = this.flashSize * VM_SCALE * LENS * (0.8 + 0.35 * age), a = age < 0.3 ? 1 : 1 - ((age - 0.3) / 0.7) ** 1.5 * 0.85;
    const R = this.camera.right, U = this.camera.up, q = this.fire;
    q.begin();
    const disc = (tile: number, size: number, turn: number, ahead: number, r: number, gr: number, b: number, al: number) => {
      const c = Math.cos(turn) * size, n = Math.sin(turn) * size;
      q.add(at.x + out.x * ahead, at.y + out.y * ahead, at.z + out.z * ahead, R.x * c + U.x * n, R.y * c + U.y * n, R.z * c + U.z * n, U.x * c - R.x * n, U.y * c - R.y * n, U.z * c - R.z * n, tile, r, gr, b, al);
    };
    disc(TILE.glow, s * 1.5, 0, 0, 0.5, 0.2, 0.04, a * 0.28);
    // The tongue turns its flat side to the eye. The star sits right on the muzzle.
    const long = s * 0.85, eye = tgt.copy(at).sub(this.camera.getPosition()), side = dir.cross(out, eye).normalize().mulScalar(s * 0.42);
    q.add(at.x + out.x * long * 0.9, at.y + out.y * long * 0.9, at.z + out.z * long * 0.9, out.x * long, out.y * long, out.z * long, side.x, side.y, side.z, SHEET.plume[0] + (frame & 3), 1, 0.72, 0.4, a * 0.7);
    disc(SHEET.star[0] + (this.flashPick & 3), s, this.flashTurn, s * 0.06, 1, 0.8, 0.5, a);
    disc(SHEET.burst[0] + (frame & 3), s * 0.45, -this.flashTurn, s * 0.08, 0.9, 0.62, 0.3, a * 0.8);
    q.end();
  }
  private ejected = false;

  /**
   * A closed fist at the end of a forearm, from the numbers of an ArmKey. Fills in the hand pose, in the
   * space of the view.
   */
  private fist(arm: Arm, a: readonly number[], off: pc.Vec3, sway: pc.Quat): void {
    const at = arm.pose.pos.set(a[0], a[1], a[2]);
    dir.set(a[3], a[4], a[5]).sub(at).mulScalar(-1).normalize();
    sway.transformVector(dir, dir);
    at.add(off);
    this.behind.copy(dir).mulScalar(-24).add(at);
    // Up and right as seen along the forearm, then the way the thumb side faces.
    const up = v2.copy(pc.Vec3.UP).sub(tmp.copy(dir).mulScalar(dir.y)).normalize(), across = v3.cross(dir, up);
    const roll = (a[6] * Math.PI) / 180, tilt = (a[7] * Math.PI) / 180;
    const thumb = up.mulScalar(Math.cos(roll)).sub(across.mulScalar(Math.sin(roll)));
    const ahead = v4.copy(dir).mulScalar(Math.cos(tilt)).sub(tmp.copy(thumb).mulScalar(Math.sin(tilt)));
    thumb.mulScalar(Math.cos(tilt)).add(tmp.copy(dir).mulScalar(Math.sin(tilt)));
    // The same two directions in the hand itself: along the forearm at rest, and where a held blade points.
    const rest = this.poses.get('knife')!.R!, f0 = arm.handInv.transformVector(v5.copy(arm.l2).normalize(), v5);
    const b0 = q2.copy(rest.rot).invert().transformVector(v6.copy(BLADE_TIP).normalize(), v6);
    b0.sub(tmp.copy(f0).mulScalar(b0.dot(f0))).normalize();
    arm.pose.rot.mul2(basis(ahead, thumb, q1), basis(f0, b0, q2).invert());
  }

  /** Where a knife held as in `hold` sits in the hand `P`: its place goes to `pos`, its rotation is returned. */
  private knifeIn(P: HandPose, hold: HandPose, pos: pc.Vec3): pc.Quat {
    const turn = qh.copy(hold.rot).invert();
    turn.mul2(P.rot, turn);
    turn.transformVector(hold.pos, pos).mulScalar(-1).add(P.pos);
    return turn;
  }

  /**
   * Put the arm on its hand pose, working back from the hand. The forearm takes over the hand's roll, so the
   * wrist only bends and never pinches; the leftover twist ends at the shoulder, off screen. The forearm points at the
   * shoulder as far as the wrist can bend, and no further.
   */
  private place(arm: Arm, shoulder: pc.Vec3, on: pc.Entity = this.root): void {
    const { pose } = arm, k = VM_SCALE * ARM_SCALE;
    on.getWorldTransform().transformPoint(pose.pos, wrist);
    qh.mul2(on.getRotation(), pose.rot);
    this.space.getWorldTransform().transformPoint(shoulder, tgt);
    // Forearm: the direction the hand would like, swung towards the shoulder.
    q1.mul2(qh, arm.handInv);
    q1.transformVector(arm.l2, tmp).mulScalar(k);
    dir.sub2(wrist, tgt).normalize();
    between(tmp, dir, q2);
    const bend = angleOf(q2), give = BEND_MAX - BEND_FREE;
    if (bend > BEND_FREE) q2.slerp(pc.Quat.IDENTITY, q2, (BEND_FREE + give * (1 - Math.exp((BEND_FREE - bend) / give))) / bend);
    q1.mul2(q2, q1);
    q1.transformVector(arm.l2, dir).normalize();
    elbow.copy(dir).mulScalar(-arm.l2.length() * k).add(wrist);
    // Upper arm: the same again, lengthened when the shoulder is far.
    qu.mul2(q1, arm.lowerInv);
    qu.transformVector(arm.l1, tmp).mulScalar(k);
    dir.sub2(elbow, tgt);
    const f = dir.length() / (arm.l1.length() * k);
    qu.mul2(between(tmp, dir, q2), qu);
    arm.upper.setPosition(tgt);
    arm.upper.setRotation(qu);
    arm.lower.setLocalPosition(tmp.copy(arm.l1).mulScalar(f));
    arm.lower.setRotation(q1);
    arm.hand.setRotation(qh);
    arm.fingers.forEach((e, i) => e.setLocalRotation(pose.fingers[i]));
  }
}

/** The blade in weapon space, see `knife` in WEAPON_META. */
const BLADE_TIP = new pc.Vec3(0, 8.12, -4.32), BLADE_ROOT = new pc.Vec3(0, 1.8, -0.95);
/** Seconds from letting a grenade go until the hand is out of view. */
const THROW = 0.26;

const v2 = new pc.Vec3(), v3 = new pc.Vec3(), v4 = new pc.Vec3(), v5 = new pc.Vec3(), v6 = new pc.Vec3(), v7 = new pc.Vec3(), mb = new pc.Mat4();
/** Rotation that takes the z axis to `z` and the y axis to `y`; both are of length one and square to each other. */
function basis(z: pc.Vec3, y: pc.Vec3, out: pc.Quat): pc.Quat {
  const x = v7.cross(y, z), d = mb.data;
  d.set([x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]);
  return out.setFromMat4(mb);
}
const v1 = new pc.Vec3(), tmp = new pc.Vec3(), tgt = new pc.Vec3(), wrist = new pc.Vec3(), elbow = new pc.Vec3(), dir = new pc.Vec3();
const tipA = new pc.Vec3(), tipB = new pc.Vec3(), rootA = new pc.Vec3(), rootB = new pc.Vec3(), m4 = new pc.Mat4();
const qh = new pc.Quat(), q1 = new pc.Quat(), q2 = new pc.Quat(), qu = new pc.Quat();
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
/** 0 to 1 by `a`, held, back to 0 after `b`. */
const plateau = (t: number, a: number, b: number) => (t <= 0 || t >= 1 ? 0 : t < a ? smooth(t / a) : t > b ? smooth((1 - t) / (1 - b)) : 1);
