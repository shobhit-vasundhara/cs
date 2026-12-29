import * as pc from 'playcanvas';
import { pinUnlit, setSunlit } from './lightmap.ts';
import { WEAPONS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import { between } from './ik.ts';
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
  rifle: { pos: [6, -10, -18.6], rot: [1.6, 4.2, -2] },
  awp: { pos: [6.3, -10.2, -18.6], rot: [1.4, 3.8, -2] },
  smg: { pos: [5.8, -10.7, -19], rot: [1.8, 4.4, -2] },
  pistol: { pos: [4.4, -8.9, -22.5], rot: [2, 4.2, 0], armR: [11, -27, -2], armL: [-13, -26, -3] },
  knife: { pos: [8.1, -8.5, -19], rot: [-8, 22, 18] },
  nade: { pos: [7.3, -8.5, -19], rot: [6, 8, 6] },
  c4: { pos: [0, -8, -20], rot: [0, 0, 0] },
};

/**
 * How a gun moves when it fires: furthest travel back and up (inches), muzzle climb, sideways turn and tilt (degrees),
 * then how fast it swings back and how soon that dies down.
 */
interface Recoil { back: number; up: number; climb: number; turn: number; tilt: number; hz: number; damp: number; flash: number }
const RECOIL: Partial<Record<WeaponId, Recoil>> = {
  ak47: { back: 2.1, up: 0.12, climb: 1.5, turn: 0.55, tilt: 1.8, hz: 6.2, damp: 0.6, flash: 11.5 },
  m4a1: { back: 1.5, up: 0.08, climb: 1.05, turn: 0.4, tilt: 1.2, hz: 7.4, damp: 0.64, flash: 9.5 },
  mp5: { back: 0.95, up: 0.05, climb: 0.65, turn: 0.35, tilt: 0.8, hz: 8.5, damp: 0.68, flash: 7.4 },
  awp: { back: 5.2, up: 0.7, climb: 7, turn: 0.8, tilt: 2.4, hz: 2.9, damp: 0.62, flash: 17.6 },
  glock: { back: 1.2, up: 0.2, climb: 5, turn: 0.7, tilt: 1.4, hz: 6.6, damp: 0.58, flash: 6.8 },
  usp: { back: 1.3, up: 0.22, climb: 5.6, turn: 0.7, tilt: 1.4, hz: 6.2, damp: 0.58, flash: 6.8 },
  deagle: { back: 2.7, up: 0.6, climb: 13, turn: 1.6, tilt: 3, hz: 4.2, damp: 0.56, flash: 12.2 },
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
const SHOULDER_R = new pc.Vec3(12, -28, -2), SHOULDER_L = new pc.Vec3(-13, -25, -5);
/** How long a muzzle flash shows, seconds. */
const FLASH = 0.055;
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
  private readonly casings: { e: pc.Entity; vel: pc.Vec3; spin: pc.Vec3; life: number }[] = [];
  private casing = 0;
  private cur: WeaponModel | null = null;
  private hidden = false;
  private fireAt = -10;
  private reloadAt = -10;
  private reloadDur = 1;
  private deployAt = -10;
  private deployDur = 0.5;
  private meleeAt = -10;
  private stab = false;
  private meleeFrom = [0, 0, 0, 0, 0, 0];
  private readonly meleeOff = [0, 0, 0, 0, 0, 0];
  private side = 1;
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
      m.update();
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
    this.light.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.7, 0.4), intensity: 1.8, range: 380, castShadows: false, affectDynamic: true, affectLightmapped: false, layers: [this.layer.id] });
    this.light.setLocalPosition(1, -0.6, -8);
    this.light.enabled = false;
    camera.addChild(this.light);

    const brass = new pc.StandardMaterial();
    brass.diffuse = new pc.Color(0.8, 0.56, 0.22);
    brass.useMetalness = true;
    brass.metalness = 1;
    brass.gloss = 0.75;
    brass.update();
    for (let i = 0; i < 12; i++) {
      const e = new pc.Entity('casing');
      e.addComponent('render', { type: 'cylinder', material: brass, castShadows: false, layers: L });
      e.enabled = false;
      this.space.addChild(e);
      this.casings.push({ e, vel: new pc.Vec3(), spin: new pc.Vec3(), life: 0 });
    }
  }

  get layerId(): number { return this.layer.id; }

  private sun = '';

  setWeapon(id: WeaponId, now: number): void {
    if (this.cur?.id === id) return;
    if (this.cur) this.cur.root.enabled = false;
    this.cur = this.guns.get(id)!;
    this.cur.root.enabled = !this.hidden;
    this.redeploy(now);
  }

  /** Play the draw animation (also used when the next grenade comes to hand). */
  redeploy(now: number): void {
    this.deployAt = now;
    this.deployDur = Math.min(0.55, WEAPONS[this.cur!.id].deployTime);
    this.reloadAt = this.pinAt = this.throwAt = this.inspectAt = this.fireAt = -10;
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

  /** Arms and gun go dark when the player stands in shade. */
  setSun(lit: boolean): void {
    const key = `${lit}${this.space.findComponents('render').length}`; // changes when another gun is built
    if (key === this.sun) return;
    this.sun = key;
    setSunlit(this.space.findComponents('render') as pc.RenderComponent[], lit);
  }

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
    // No two shots alike, but always back and up.
    const some = () => 0.85 + Math.random() * 0.3, either = () => (Math.random() - 0.5) * 2;
    this.back.push(r.back * some());
    this.up.push(r.up * some());
    this.climb.push(r.climb * some());
    this.turn.push(r.turn * either());
    this.tilt.push(r.tilt * either());
    this.flashPick = Math.floor(Math.random() * 4);
    this.flashTurn = Math.random() * 6.28;
    this.flashSize = r.flash * (0.8 + Math.random() * 0.45);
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
    this.meleeFrom = [...this.meleeOff];
    // Combos alternate; a fresh attack comes from the right.
    this.side = stab ? -1 : now - this.meleeAt > 0.9 ? 1 : -this.side;
    this.meleeAt = now; this.stab = stab; this.inspectAt = -10;
  }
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
    const g = this.cur;
    const kt = now - this.fireAt;
    if (kt > FLASH) this.light.enabled = false;
    if (!g || this.hidden || kt > FLASH || !RECOIL[g.id]) this.fire.entity.enabled = false;
    if (!g || this.hidden) return;
    // Hands are worked out with even scale; the lens goes on at the end.
    this.space.setLocalScale(VM_SCALE, VM_SCALE, VM_SCALE);
    const pose = poseOf(g.id), def = WEAPONS[g.id], M = g.meta;
    let [px, py, pz] = pose.pos, [rx, ry, rz] = pose.rot;

    pz += this.back.step(dt);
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

    const de = 1 - settle(clamp01((now - this.deployAt) / this.deployDur));
    py -= de * 11; rx -= de * 40; rz += de * 12;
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
    if (g.id === 'awp' && kt > 0.22 && kt < 1.3) {
      // Right hand works the bolt: up, back, forward, down.
      const t = (kt - 0.22) / 1.08, w = plateau(t, 0.16, 0.84);
      bolt = plateau(clamp01((t - 0.22) / 0.56), 0.35, 0.6);
      R.mix(this.poses.get('awp:bolt')?.R, w, 0.4 * w, bolt * M.travel!);
      rz += w * 9; ry += w * 3; py -= w * 0.8;
      if (t > 0.45 && this.reloadDur !== -1 && !this.ejected) { this.ejected = true; this.eject(g); }
    } else this.ejected = false;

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
        const t = (rt - 0.6) / 0.32, w = plateau(t, 0.3, 0.75);
        bolt = plateau(clamp01((t - 0.32) / 0.38), 0.6, 0.72);
        if (locks && this.empty && t < 0.72) bolt = 1;
        L.mix(this.poses.get(`${g.id}:rack`)?.L, w, 0, bolt * M.travel);
        rz -= w * (pistol ? 0 : 14);
      }
    }
    py += lift;

    const it = (now - this.inspectAt) / 2.8;
    if (it >= 0 && it < 1) {
      const w = plateau(it, 0.16, 0.86), s = Math.sin(it * Math.PI * 2);
      ry += w * (34 + s * 22); rz += w * (22 + s * 28); px -= w * 2.6; py += w * 2; pz -= w * 1.5;
    }

    const mo = this.meleeOff;
    swing(g.id === 'knife' ? (this.stab ? STAB : this.side > 0 ? SLASH_L : SLASH_R) : null, now - this.meleeAt, this.meleeFrom, mo);
    px += mo[0]; py += mo[1]; pz += mo[2]; rx += mo[3]; ry += mo[4]; rz += mo[5];

    if (def.model.kind === 'grenade') {
      const pin = clamp01((now - this.pinAt) / 0.22);
      if (this.pinAt > 0) {
        leftOut = pin >= 1;
        L.copy(this.poses.get(`${g.id}:pin`)!.L!);
        L.pos.x -= pin * 5; L.pos.y += pin * 1.5;
        px += pin * 1.6; py += pin * 3; pz += pin * 3.5; rx += pin * 24;
      }
      const tt = (now - this.throwAt) / 0.3;
      if (tt >= 0 && tt < 1) { const s = easeOut(tt); px += 1.6 - s * 6; py += 3 - s * 9; pz += 3.5 - s * 12; rx += 24 - s * 90; }
      g.root.enabled = !(tt > 0.3 && this.throwAt > 0);
    }
    if (g.id === 'c4' && this.busy > 0.05) { py += this.busy * 1.8; const tap = Math.sin(now * 13); L.mix(this.poses.get('c4:tap')?.L, this.busy, Math.max(0, tap) * 0.8); L.pos.x += Math.sin(now * 5) * 0.7 * this.busy; }

    if (g.bolt && M.travel) g.bolt.setLocalPosition(0, 0, bolt * M.travel);
    if (g.mag) { g.mag.setLocalPosition(0, magY, 0); g.mag.enabled = magOn; }
    this.root.setLocalPosition(px, py, pz);
    this.root.setLocalEulerAngles(rx, ry, rz);

    this.place(this.right, pose.armR ? v1.set(...pose.armR) : SHOULDER_R);
    if (leftOut) L.copy(this.poses.get('usp')!.L!).pos.set(-14, -22, 8);
    this.place(this.left, pose.armL && !leftOut ? v1.set(...pose.armL) : SHOULDER_L);
    this.space.setLocalScale(VM_SCALE * LENS, VM_SCALE * LENS, VM_SCALE);
    if (kt <= FLASH && RECOIL[g.id]) this.drawFire(g, kt);
  }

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
    disc(TILE.glow, s * 2.6, 0, 0, 0.3, 0.14, 0.04, a * 0.8);
    // The tongue turns its flat side to the eye.
    const long = s * 1.5, eye = tgt.copy(at).sub(this.camera.getPosition()), side = dir.cross(out, eye).normalize().mulScalar(s * 0.75);
    q.add(at.x + out.x * long * 0.95, at.y + out.y * long * 0.95, at.z + out.z * long * 0.95, out.x * long, out.y * long, out.z * long, side.x, side.y, side.z, SHEET.plume[0] + (frame & 3), 1.25, 1.12, 1, a);
    disc(SHEET.burst[0] + (frame & 3), s, this.flashTurn + age * 0.5, s * 0.25, 1.15, 1.02, 0.9, a);
    disc(SHEET.burst[0] + ((frame + 2) & 3), s * 0.55, -this.flashTurn, s * 0.7, 0.8, 0.7, 0.55, a);
    q.end();
  }
  private ejected = false;

  /**
   * Put the arm on its hand pose, working back from the hand. The forearm takes over the hand's roll, so the
   * wrist only bends and never pinches; the leftover twist ends at the shoulder, off screen.
   */
  private place(arm: Arm, shoulder: pc.Vec3): void {
    const { pose } = arm, k = VM_SCALE * ARM_SCALE;
    this.root.getWorldTransform().transformPoint(pose.pos, wrist);
    qh.mul2(this.root.getRotation(), pose.rot);
    this.space.getWorldTransform().transformPoint(shoulder, tgt);
    // Forearm: the direction the hand would like, swung to point at the shoulder.
    q1.mul2(qh, arm.handInv);
    q1.transformVector(arm.l2, tmp).mulScalar(k);
    dir.sub2(wrist, tgt).normalize();
    q1.mul2(between(tmp, dir, q2), q1);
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

/**
 * Knife attacks as keyframes: seconds, then offsets from the rest pose (x, y, z, pitch, yaw, roll).
 * The hit lands on the click, as in CS, so the blade has to be across the view within a tenth of a second.
 */
type Key = readonly [t: number, x: number, y: number, z: number, rx: number, ry: number, rz: number];
/** Right to left, falling. */
const SLASH_L: readonly Key[] = [[0.045, 1.5, 2.6, 0.5, 8, -20, -16], [0.11, -5, 2.2, -5, 2, 26, 22], [0.17, -11, -0.8, -5, -6, 62, 48], [0.23, -13.5, -3.5, -3, -10, 74, 56], [0.52, 0, 0, 0, 0, 0, 0]];
/** Back again from low left, rising to the right. */
const SLASH_R: readonly Key[] = [[0.06, -10, -0.5, -3, -4, 58, 44], [0.11, -5, 2.4, -6, 2, 26, 4], [0.16, 0, 3.2, -6, 6, -6, -42], [0.22, 3.5, 1.2, -4, 4, -24, -66], [0.5, 0, 0, 0, 0, 0, 0]];
const STAB: readonly Key[] = [[0.08, 1.2, 2.4, 4, 14, -8, 6], [0.17, -4, 0.4, -5.5, -34, 10, -14], [0.27, -4.3, 0, -6, -37, 11, -16], [0.42, -2.2, -1.2, -2, -26, 4, -5], [0.72, 0, 0, 0, 0, 0, 0]];

/** Offsets at `t` seconds into `keys`, starting from `from`. Rests when there is no attack. */
function swing(keys: readonly Key[] | null, t: number, from: readonly number[], out: number[]): void {
  const n = keys ? keys.findIndex((k) => t < k[0]) : -1;
  if (!keys || n < 0 || t < 0) { out.fill(0); return; }
  // Cubic through the keys, with a stop at both ends.
  const at = (i: number, c: number) => (i < 0 ? from[c] : keys[Math.min(i, keys.length - 1)][c + 1]), time = (i: number) => (i < 0 ? 0 : keys[Math.min(i, keys.length - 1)][0]);
  const slope = (i: number, c: number) => (i < 0 || i >= keys.length - 1 ? 0 : (at(i + 1, c) - at(i - 1, c)) / (time(i + 1) - time(i - 1)));
  const t0 = time(n - 1), h = time(n) - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
  for (let c = 0; c < 6; c++) out[c] = (2 * u3 - 3 * u2 + 1) * at(n - 1, c) + (u3 - 2 * u2 + u) * h * slope(n - 1, c) + (3 * u2 - 2 * u3) * at(n, c) + (u3 - u2) * h * slope(n, c);
}

const v1 = new pc.Vec3(), tmp = new pc.Vec3(), tgt = new pc.Vec3(), wrist = new pc.Vec3(), elbow = new pc.Vec3(), dir = new pc.Vec3();
const qh = new pc.Quat(), q1 = new pc.Quat(), q2 = new pc.Quat(), qu = new pc.Quat();
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
/** Runs a little past the end and comes back. */
const settle = (t: number) => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
const easeIn = (t: number) => t * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
/** 0 to 1 by `a`, held, back to 0 after `b`. */
const plateau = (t: number, a: number, b: number) => (t <= 0 || t >= 1 ? 0 : t < a ? smooth(t / a) : t > b ? smooth((1 - t) / (1 - b)) : 1);
