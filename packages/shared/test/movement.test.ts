import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CollisionWorld, createTrace } from '../src/physics/world.ts';
import { boxBrush, rampBrush, type Brush } from '../src/physics/brush.ts';
import { PlayerMover, createPlayerMoveState, type PlayerMoveState } from '../src/movement/pmove.ts';
import { Btn, createCmd, type UserCmd } from '../src/movement/usercmd.ts';
import { TICK_DT, WEAPON_MAX_SPEED } from '../src/config/movement.ts';
import { buildDevRange } from '../src/map/dev-range.ts';

const FLOOR = () => boxBrush(-4096, -32, -4096, 4096, 0, 4096, 'floor');

function setup(extra: Brush[] = []) {
  const world = new CollisionWorld([FLOOR(), ...extra]);
  const mover = new PlayerMover(world);
  const s = createPlayerMoveState();
  s.pos.y = 0;
  const cmd = createCmd();
  cmd.dt = TICK_DT;
  const run = (ticks: number, f: (c: UserCmd, i: number) => void = () => {}, maxSpeed: number = WEAPON_MAX_SPEED.knife) => {
    for (let i = 0; i < ticks; i++) {
      cmd.forward = 0; cmd.side = 0; cmd.buttons = 0;
      f(cmd, i);
      cmd.seq++;
      mover.move(s, cmd, maxSpeed);
    }
  };
  run(2); // settle onto ground
  return { world, mover, s, cmd, run };
}

const speed = (s: PlayerMoveState) => Math.hypot(s.vel.x, s.vel.z);

test('reaches weapon max speed on flat ground', () => {
  const { s, run } = setup();
  run(120, (c) => { c.forward = 1; });
  assert.ok(Math.abs(speed(s) - 250) < 0.5, `speed ${speed(s)}`);
  assert.ok(s.onGround);
  const t = setup();
  t.run(120, (c) => { c.forward = 1; }, WEAPON_MAX_SPEED.ak47);
  assert.ok(Math.abs(speed(t.s) - 221) < 0.5);
});

test('acceleration: 0 -> 250 takes ~0.2-0.4 s', () => {
  const { s, run } = setup();
  let ticks = 0;
  run(120, (c) => { c.forward = 1; if (speed(s) < 249) ticks++; });
  const t = ticks * TICK_DT;
  assert.ok(t > 0.15 && t < 0.45, `accel time ${t}`);
});

test('friction stop from 250 takes ~0.55 s', () => {
  const { s, run } = setup();
  run(120, (c) => { c.forward = 1; });
  let ticks = 0;
  run(120, () => { if (speed(s) > 0) ticks++; });
  const t = ticks * TICK_DT;
  assert.ok(t > 0.45 && t < 0.65, `stop time ${t}`);
});

test('counter-strafe stops far faster than releasing', () => {
  const { s, run } = setup();
  run(120, (c) => { c.side = 1; });
  let ticks = 0;
  while (s.vel.x > 0 && ticks < 60) { run(1, (c) => { c.side = -1; }); ticks++; }
  const t = ticks * TICK_DT;
  // CS reference: ~9 ticks at 60 Hz (friction 4 + accelerate 5) vs ~0.55 s releasing keys.
  assert.ok(t <= 0.17, `counter-strafe ${t}`);
});

test('walk and duck speeds match CS multipliers', () => {
  const w = setup();
  w.run(120, (c) => { c.forward = 1; c.buttons = Btn.WALK; });
  assert.ok(Math.abs(speed(w.s) - 130) < 0.5, `walk ${speed(w.s)}`);
  const d = setup();
  d.run(120, (c) => { c.forward = 1; c.buttons = Btn.DUCK; });
  assert.ok(Math.abs(speed(d.s) - 83.25) < 0.5, `duck ${speed(d.s)}`);
  assert.ok(d.s.ducked && d.s.eyeHeight === 30);
});

test('jump apex ~45 units and no auto-jump while held', () => {
  const { s, run } = setup();
  let apex = 0;
  let landings = 0;
  let wasGround = true;
  run(240, (c) => {
    c.buttons = Btn.JUMP;
    apex = Math.max(apex, s.pos.y);
    if (s.onGround && !wasGround) landings++;
    wasGround = s.onGround;
  });
  assert.ok(apex > 44 && apex < 46.5, `apex ${apex}`);
  assert.equal(landings, 1, 'holding jump must not re-jump');
});

test('jump stamina penalises consecutive jumps', () => {
  const { s, run } = setup();
  run(120, (c) => { c.forward = 1; });
  const before = speed(s);
  run(1, (c) => { c.forward = 1; c.buttons = Btn.JUMP; });
  for (let i = 0; i < 120 && !s.onGround; i++) run(1, (c) => { c.forward = 1; });
  run(1, (c) => { c.forward = 1; c.buttons = Btn.JUMP; });
  assert.ok(speed(s) < before * 0.95, `after 2nd jump ${speed(s)} vs ${before}`);
});

test('window glass stops people and grenades, but neither shots nor sight', () => {
  const pane = boxBrush(-100, 0, -52, 100, 120, -48, 'glass');
  pane.pane = true;
  const { world, s, run } = setup([pane]);
  run(120, (c) => { c.forward = 1; });
  assert.ok(s.pos.z > -48, `walked through to ${s.pos.z}`);
  const o = { x: 0, y: 0, z: 0 }, from = { x: 0, y: 60, z: 0 }, to = { x: 0, y: 60, z: -100 };
  assert.equal(world.trace(from, to, o, o, createTrace()).fraction, 1);
  assert.ok(world.trace(from, to, { x: -2, y: -2, z: -2 }, { x: 2, y: 2, z: 2 }, createTrace()).fraction < 1);
});

test('steps: 16 and 18 climb, 20 blocks', () => {
  for (const [h, climbs] of [[16, true], [18, true], [20, false]] as const) {
    const { s, run } = setup([boxBrush(64, 0, -64, 2000, h, 64, 'trim')]);
    run(90, (c) => { c.side = 1; }); // yaw 0: right = +x
    if (climbs) assert.ok(Math.abs(s.pos.y - h) < 0.1 && s.pos.x > 80, `h=${h} y=${s.pos.y}`);
    else assert.ok(s.pos.y < 1 && s.pos.x < 64 - 15, `h=${h} should block, x=${s.pos.x}`);
  }
});

test('wall slide keeps tangential speed', () => {
  const { s, run } = setup([boxBrush(48, 0, -2048, 80, 128, 2048, 'wall')]);
  run(240, (c) => { c.forward = 1; c.side = 1; });
  assert.ok(s.pos.x < 48 - 16 + 0.01 && s.pos.x > 48 - 16 - 0.5, `x ${s.pos.x}`);
  assert.ok(Math.abs(s.vel.z) > 150, `slide vz ${s.vel.z}`);
});

test('crouch tunnel: standing blocked, ducked passes, cannot stand inside', () => {
  const roof = boxBrush(64, 48, -128, 512, 112, 128, 'concrete');
  const stand = setup([roof]);
  stand.run(120, (c) => { c.side = 1; });
  assert.ok(stand.s.pos.x < 64 - 15, `standing x ${stand.s.pos.x}`);

  const duck = setup([roof]);
  duck.run(120, (c) => { c.side = 1; c.buttons = Btn.DUCK; });
  assert.ok(duck.s.pos.x > 100, `ducked x ${duck.s.pos.x}`);
  duck.run(10, () => {}); // release duck inside tunnel
  assert.ok(duck.s.ducked, 'must stay ducked under roof');
});

test('eyes move smoothly when crouching, standing up and changing one\'s mind, on the ground and in the air', () => {
  const t = setup();
  const height = () => t.s.eyeHeight;
  let last = 64;
  /** Largest step of the eyes in one tick, apart from the fall or jump itself. */
  const watch = (ticks: number, buttons: number): number => {
    let most = 0;
    for (let i = 0; i < ticks; i++) {
      t.run(1, (c) => { c.buttons = buttons; });
      const eye = t.s.pos.y + height();
      most = Math.max(most, Math.abs(eye - last) - Math.abs(t.s.vel.y) * TICK_DT);
      last = eye;
    }
    return most;
  };
  assert.ok(watch(40, Btn.DUCK) < 7 && height() === 30, `down ${height()}`);
  assert.ok(watch(3, 0) < 7 && height() > 30 && height() < 60, `coming up ${height()}`);
  assert.ok(watch(4, Btn.DUCK) < 7, 'down again half way');
  assert.ok(watch(30, 0) < 7 && height() === 64, `up ${height()}`);
  assert.ok(watch(6, Btn.JUMP) < 9 && !t.s.onGround);
  assert.ok(watch(10, Btn.DUCK) < 9 && t.s.ducked && height() === 30, `air ${height()}`);
  assert.ok(watch(4, 0) < 9, 'up in the air');
  assert.ok(watch(90, 0) < 9 && t.s.onGround && height() === 64, `landed ${height()}`);
});

test('crouch-jump clears a 56 crate, standing jump does not', () => {
  const attempt = (duck: boolean) => {
    const t = setup([boxBrush(48, 0, -64, 2000, 56, 64, 'crate')]);
    t.s.pos.x = -400;
    let jumped = false;
    t.run(200, (c) => {
      c.side = 1;
      if (!jumped && t.s.pos.x > -20) { c.buttons = Btn.JUMP; jumped = true; }
      else if (jumped && duck) c.buttons = Btn.DUCK;
    });
    return t.s.pos.y;
  };
  assert.ok(attempt(false) < 1, 'standing jump must not reach 56');
  const y = attempt(true);
  assert.ok(Math.abs(y - 56) < 0.1, `crouch jump y ${y}`);
});

test('ramps: shallow walkable, steep slides back', () => {
  const shallow = setup([rampBrush(32, 0, -64, 288, 96, 64, '+x', 'c'), boxBrush(288, 0, -64, 2000, 96, 64, 'c')]);
  shallow.run(180, (c) => { c.side = 1; });
  assert.ok(Math.abs(shallow.s.pos.y - 96) < 0.5 && shallow.s.pos.x > 300, `shallow y ${shallow.s.pos.y}`);

  const steep = setup([rampBrush(32, 0, -64, 160, 160, 64, '+x', 'c')]);
  steep.run(180, (c) => { c.side = 1; });
  assert.ok(steep.s.pos.y < 40, `steep y ${steep.s.pos.y}`);
});

test('determinism: identical cmd streams give identical states', () => {
  const a = setup(), b = setup();
  const script = (c: UserCmd, i: number) => {
    c.yaw = (i * 7.3) % 360;
    c.forward = i % 50 < 30 ? 1 : 0;
    c.side = i % 23 < 10 ? -1 : 1;
    c.buttons = (i % 90 === 0 ? Btn.JUMP : 0) | (i % 200 > 150 ? Btn.DUCK : 0);
  };
  a.run(1000, script);
  b.run(1000, script);
  assert.deepEqual(a.s, b.s);
});

test('dev_range: spawn is valid and run-around does not leave the map', () => {
  const map = buildDevRange();
  const world = new CollisionWorld(map.brushes);
  const mover = new PlayerMover(world);
  const s = createPlayerMoveState();
  s.pos.x = map.spawns[0].pos.x; s.pos.y = map.spawns[0].pos.y; s.pos.z = map.spawns[0].pos.z;
  const cmd = createCmd();
  cmd.dt = TICK_DT;
  for (let i = 0; i < 6000; i++) {
    cmd.yaw = (i * 3.1) % 360;
    cmd.forward = 1;
    cmd.side = i % 120 < 60 ? 1 : -1;
    cmd.buttons = i % 75 === 0 ? Btn.JUMP : 0;
    mover.move(s, cmd, 250);
    assert.ok(Math.abs(s.pos.x) < 1024 && Math.abs(s.pos.z) < 1024 && s.pos.y > -1 && s.pos.y < 200, `escaped at tick ${i}: ${JSON.stringify(s.pos)}`);
  }
});
