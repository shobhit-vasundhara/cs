import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMap } from '@sandline/shared/map/index.ts';
import { CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { vec3 } from '@sandline/shared/math/vec3.ts';
import { JOINT, Ragdoll } from '../src/render/ragdoll.ts';
import { spread } from '../src/render/smoke.ts';

/** Somebody standing upright with a rifle, facing -Z. */
const STAND = [0, 37, 0, 0, 52, 0, 0, 66, -2, -8, 55, 0, -10, 48, -4, -3, 50, -10, 8, 55, 0, 10, 48, -4, 4, 50, -8, -4, 34, 0, -5, 18, -2, -5, 4, 0, 4, 34, 0, 5, 18, -2, 5, 4, 0];
const SIZES = { arm: 8.2, fore: 7.2, thigh: 17, shin: 13.5 };
const world = new CollisionWorld(getMap('de_dust2').brushes), spawn = getMap('de_dust2').spawns[0].pos;

function fall(from: { x: number; y: number; z: number }, push: [number, number, number, number]): Ragdoll {
  const at = STAND.map((v, i) => v + [from.x, from.y, from.z][i % 3]), r = new Ragdoll(at, SIZES, { x: 0, y: 0, z: 0 }, world);
  r.push(...push);
  for (let i = 0; i < 400 && !r.rest; i++) r.step(1 / 60);
  return r;
}

test('a body falls over, stays in one piece and comes to rest on the floor', () => {
  const tr = createTrace();
  for (const [i, x, y, z] of [[JOINT.chest, 0, 40, 400], [JOINT.head, 300, 60, 0], [JOINT.chest, -900, 200, -900], [JOINT.kneeL, 0, 0, -200], [JOINT.chest, 0, 0, 0]] as [number, number, number, number][]) {
    const r = fall(spawn, [i, x, y, z]), P = (j: number) => vec3(r.p[j * 3], r.p[j * 3 + 1], r.p[j * 3 + 2]), gap = (a: number, b: number) => Math.hypot(P(a).x - P(b).x, P(a).y - P(b).y, P(a).z - P(b).z);
    assert.ok(r.rest, 'it lies still');
    assert.ok([...r.p].every(Number.isFinite));
    world.trace(P(JOINT.hips), vec3(P(JOINT.hips).x, P(JOINT.hips).y - 300, P(JOINT.hips).z), vec3(), vec3(), tr);
    const floor = tr.endPos.y;
    assert.ok(P(JOINT.hips).y - floor < 16 && P(JOINT.chest).y - floor < 24, `lies flat: hips ${P(JOINT.hips).y - floor}, chest ${P(JOINT.chest).y - floor}`);
    for (let j = 0; j < 15; j++) assert.ok(P(j).y > floor - 40, `point ${j} is not under the floor`);
    for (const [a, b, want] of [[JOINT.armL, JOINT.elbowL, SIZES.arm], [JOINT.elbowR, JOINT.handR, SIZES.fore], [JOINT.legL, JOINT.kneeL, SIZES.thigh], [JOINT.kneeR, JOINT.footR, SIZES.shin]]) assert.ok(Math.abs(gap(a, b) - want) < want * 0.15, `limb ${a}-${b}: ${gap(a, b)} for ${want}`);
  }
});

test('a body falls the way it was hit', () => {
  const to = (x: number, z: number) => { const r = fall(spawn, [JOINT.chest, x, 60, z]); return [r.p[JOINT.head * 3] - spawn.x, r.p[JOINT.head * 3 + 2] - spawn.z]; };
  assert.ok(to(0, 380)[1] > 12);
  assert.ok(to(380, 0)[0] > 12);
});

test('smoke fills the open and never passes a wall', () => {
  const at = { x: spawn.x, y: spawn.y + 2, z: spawn.z }, cells = spread(world, at), tr = createTrace(), zero = vec3();
  assert.ok(cells[(3 * 28 + 14) * 28 + 14] > 0.8, 'thick at the grenade');
  let inside = 0, filled = 0;
  for (let i = 0; i < cells.length; i++) {
    const p = vec3(at.x - 182 + ((i % 28) + 0.5) * 13, at.y - 26 + (Math.floor(i / 784) + 0.5) * 13, at.z - 182 + ((Math.floor(i / 28) % 28) + 0.5) * 13);
    if (cells[i] > 0) filled++;
    if (cells[i] > 0 && world.testPosition(p, zero, zero, tr)) inside++;
  }
  assert.ok(filled > 1000);
  assert.equal(inside, 0);
});
