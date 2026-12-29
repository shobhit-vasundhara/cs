import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICK_DT } from '../src/config/movement.ts';
import { createPlayerMoveState } from '../src/movement/pmove.ts';
import { Btn, createCmd } from '../src/movement/usercmd.ts';
import { WEAPONS } from '../src/weapons/defs.ts';
import { WeaponSim, createArmory, giveWeapon, type WeaponEvent } from '../src/weapons/weapon-sim.ts';
import { applyDamage } from '../src/weapons/damage.ts';
import { rayVsBody } from '../src/weapons/hitbox.ts';
import { vec3 } from '../src/math/vec3.ts';

function rig(id: Parameters<typeof giveWeapon>[1]) {
  const a = createArmory();
  giveWeapon(a, id);
  const move = createPlayerMoveState();
  move.onGround = true;
  const sim = new WeaponSim();
  const cmd = createCmd();
  cmd.dt = TICK_DT;
  const events: WeaponEvent[] = [];
  const run = (ticks: number, buttons = 0) => {
    for (let i = 0; i < ticks; i++) { cmd.seq++; cmd.buttons = buttons; sim.step(a, move, cmd, -1, 0, events); }
  };
  run(Math.ceil(WEAPONS[id].deployTime / TICK_DT) + 1);
  events.length = 0;
  return { a, move, run, events, cmd };
}
const fires = (e: WeaponEvent[]) => e.filter((x) => x.type === 'fire').length;

test('AK-47 full-auto cadence matches cycle time (0.0955 s)', () => {
  const r = rig('ak47');
  r.run(60, Btn.ATTACK); // 1 s
  const n = fires(r.events);
  assert.ok(n >= 10 && n <= 11, `shots in 1s: ${n}`);
  assert.equal(r.a.slots[0]!.clip, 30 - n);
});

test('semi-auto pistols fire once per trigger press', () => {
  const r = rig('glock');
  r.run(60, Btn.ATTACK);
  assert.equal(fires(r.events), 1);
  r.run(1, 0); // release
  r.events.length = 0;
  for (let i = 0; i < 5; i++) { r.run(15, Btn.ATTACK); r.run(1, 0); }
  assert.equal(fires(r.events), 5);
});

test('reload takes reload time and moves ammo from reserve', () => {
  const r = rig('ak47');
  r.run(30, Btn.ATTACK);
  const clip = r.a.slots[0]!.clip;
  r.run(1, Btn.RELOAD);
  r.run(Math.floor(2.4 / TICK_DT));
  assert.equal(r.a.slots[0]!.clip, clip, 'not finished before 2.45 s');
  r.run(6);
  assert.equal(r.a.slots[0]!.clip, 30);
  assert.equal(r.a.slots[0]!.reserve, 90 - (30 - clip));
});

test('empty mag + trigger starts reload; no ammo gives dry fire', () => {
  const r = rig('deagle');
  r.a.slots[1]!.clip = 0;
  r.run(1, Btn.ATTACK);
  assert.ok(r.events.some((e) => e.type === 'reload'));
  const r2 = rig('deagle');
  r2.a.slots[1]!.clip = 0;
  r2.a.slots[1]!.reserve = 0;
  r2.run(1, Btn.ATTACK);
  assert.ok(r2.events.some((e) => e.type === 'dryfire'));
});

test('spray: recoil climbs, capped at upMax, and recovers when released', () => {
  const r = rig('ak47');
  r.run(90, Btn.ATTACK);
  assert.ok(r.a.punchPitch > 4 && r.a.punchPitch <= 5.75 + 1e-9, `punch ${r.a.punchPitch}`);
  r.run(90, 0);
  assert.ok(Math.abs(r.a.punchPitch) < 0.01 && r.a.shotsFired === 0);
});

test('first shot standing is accurate; moving and air are not', () => {
  const spreadOf = (onGround: boolean, speed: number) => {
    const r = rig('ak47');
    r.move.onGround = onGround;
    r.move.vel.x = speed;
    r.run(1, Btn.ATTACK);
    return (r.events.find((e) => e.type === 'fire') as Extract<WeaponEvent, { type: 'fire' }>).spread;
  };
  const still = spreadOf(true, 0), run = spreadOf(true, 221), air = spreadOf(false, 0);
  assert.ok(still < 0.006, `still ${still}`);
  assert.ok(run > still * 5, `run ${run}`);
  assert.ok(air > run, `air ${air}`);
});

test('CS damage: AK headshot kills through helmet, AK body does not one-tap', () => {
  const v = { health: 100, armor: 100, helmet: true };
  applyDamage(v, WEAPONS.ak47, 36, 500, 'head');
  assert.ok(v.health <= 0, `hp ${v.health}`);
  const v2 = { health: 100, armor: 100, helmet: true };
  const d = applyDamage(v2, WEAPONS.ak47, 36, 500, 'chest');
  assert.ok(d === 27, `chest dmg ${d}`);
  const v3 = { health: 100, armor: 100, helmet: true };
  applyDamage(v3, WEAPONS.awp, 115, 1000, 'chest');
  assert.ok(v3.health <= 0, 'AWP chest kills');
});

test('hitboxes: head, chest and legs are distinguished; rotation applied', () => {
  const out = { t: 0, group: 'chest' as const } as { t: number; group: 'head' | 'chest' | 'stomach' | 'arm' | 'leg' };
  const feet = vec3(0, 0, -500);
  const shoot = (y: number, yaw = 0) => rayVsBody(vec3(0, y, 0), vec3(0, 0, -1), 4096, feet, yaw, false, out)?.group ?? null;
  assert.equal(shoot(65), 'head');
  assert.equal(shoot(50), 'chest');
  assert.equal(shoot(10), null); // between legs, facing us
  assert.equal(shoot(10, 90), 'leg'); // side-on, legs overlap
  assert.equal(shoot(80), null);
  // The drawn head: a runner's leans forward, a crouched one's is at 40.
  const at = (x: number, y: number, z: number, ducked: boolean) => rayVsBody(vec3(400, y, feet.z + z), vec3(-1, 0, 0), 4096, vec3(-x, 0, feet.z), 0, ducked, out)?.group ?? null;
  assert.equal(at(4, 62, -9, false), 'head');
  assert.equal(at(2, 41, -9, true), 'head');
});
