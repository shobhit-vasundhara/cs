import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDust } from '../src/map/de-dust.ts';
import { CollisionWorld } from '../src/physics/world.ts';
import { Room, type Conn } from '../src/net/room.ts';
import { NetClient, type Transport } from '../src/net/net-client.ts';
import { MSG_CMD, PROTOCOL, Writer, decodeCmds, encodeCmds, type RoomOptions } from '../src/net/protocol.ts';
import { RADIO, radioIndex } from '../src/game/radio.ts';
import { Btn, createCmd } from '../src/movement/usercmd.ts';
import type { WeaponEvent } from '../src/weapons/weapon-sim.ts';

const map = buildDust(), world = new CollisionWorld(map.brushes);

/** Client and room joined by queues that delay each direction by `lag` ticks plus random jitter. */
function link(options: RoomOptions, lag: number, jitter = 0) {
  const room = new Room('TEST', map, options);
  let now = 0;
  const up: [number, string | Uint8Array][] = [], down: [number, string | Uint8Array][] = [];
  const at = (q: [number, unknown][]) => Math.max(q.length ? q[q.length - 1][0] : 0, now + lag + Math.floor(Math.random() * (jitter + 1)));
  const conn: Conn = { send: (d) => down.push([at(down), d]) };
  const tr: Transport = { send: (d) => up.push([at(up), d]), onData: null, onClose: null, close() {} };
  const client = new NetClient(world, tr);
  assert.equal(room.join(conn, { t: 'join', v: PROTOCOL, name: 'Tester', team: 'T' }), null);
  const events: WeaponEvent[] = [], cmd = createCmd();
  const step = (f?: (c: typeof cmd) => void) => {
    now++;
    while (up.length && up[0][0] <= now) room.receive(conn, up.shift()![1]);
    room.tick();
    while (down.length && down[0][0] <= now) tr.onData!(down.shift()![1]);
    cmd.buttons = 0; cmd.slot = -1;
    f?.(cmd);
    client.tick(cmd, events);
    client.frame(1 / 60);
    return events;
  };
  return { room, client, step, me: () => room.sim.byId(client.id)! };
}

test('prediction matches the server exactly under 100 ms latency with jitter', () => {
  const { client, step, me } = link({ map: 'de_dust2', mode: 'tdm', difficulty: 'normal', bots: 0, open: false }, 3, 2);
  for (let i = 0; i < 30; i++) step();
  let shots = 0;
  for (let i = 0; i < 900; i++) {
    const ev = step((c) => {
      c.forward = Math.sin(i / 40) > -0.5 ? 1 : -1; c.side = Math.sign(Math.sin(i / 23)); c.yaw = (i * 1.7) % 360; c.pitch = Math.sin(i / 50) * 20;
      if (i % 60 < 3) c.buttons |= Btn.JUMP;
      if (i % 90 > 60) c.buttons |= Btn.DUCK;
      if (i % 120 > 80) c.buttons |= Btn.ATTACK;
    });
    shots += ev.filter((e) => e.type === 'fire').length;
  }
  for (let i = 0; i < 30; i++) step((c) => { c.forward = c.side = 0; });
  assert.ok(shots > 30, `only ${shots} shots`);
  assert.equal(client.corrections, 0);
  assert.equal(me().shots, shots, 'server fired a different number of rounds');
  assert.deepEqual(client.core.armory.slots[0], me().armory.slots[0]);
  assert.ok(Math.hypot(client.core.move.pos.x - me().move.pos.x, client.core.move.pos.z - me().move.pos.z) < 1);
});

test('speed hacks gain nothing: extra commands are not simulated', () => {
  const { room, client, step, me } = link({ map: 'de_dust2', mode: 'tdm', difficulty: 'normal', bots: 0, open: false }, 0);
  for (let i = 0; i < 90; i++) step();
  const p = me(), fair = 120 + 14;
  const time0 = p.armory.time;
  for (let i = 0; i < 120; i++) {
    for (let k = 0; k < 4; k++) { const c = createCmd(); c.seq = p.lastSeq + 1; c.forward = 1; room.sim.enqueue(p, c); }
    room.tick();
  }
  const ran = Math.round((p.armory.time - time0) * 60);
  assert.ok(ran <= fair, `${ran} commands ran in 120 ticks`);
  assert.ok(client.id >= 0);
});

test('a stall on the line leaves no lasting delay', () => {
  for (const stall of [10, 30, 90]) {
    const { client, step, me } = link({ map: 'de_dust2', mode: 'tdm', difficulty: 'normal', bots: 0, open: false }, 1);
    const walk = (i: number) => (c: ReturnType<typeof createCmd>) => { c.forward = i % 200 < 100 ? 1 : -1; c.yaw = i % 360; };
    for (let i = 0; i < 200; i++) step(walk(i));
    // Nothing arrives for a while, then everything does at once.
    const p = me(), room = p.queue, held: ReturnType<typeof createCmd>[] = [], push = room.push.bind(room);
    room.push = (...c) => held.push(...c);
    for (let i = 0; i < stall; i++) step(walk(i));
    room.push = push;
    room.push(...held.slice(0, 24));
    for (let i = 0; i < 60; i++) step(walk(i));
    assert.ok(me().queue.length <= 1, `${me().queue.length} commands still wait after a stall of ${stall} ticks`);
    const seen = client.corrections;
    for (let i = 0; i < 300; i++) step(walk(i));
    assert.equal(client.corrections, seen, 'prediction has to settle');
  }
});

test('malformed and hostile messages are rejected', () => {
  assert.equal(decodeCmds(new Uint8Array([MSG_CMD, 5, 1, 2])), null);
  assert.equal(decodeCmds(new Uint8Array([])), null);
  const c = createCmd();
  c.yaw = NaN;
  assert.equal(decodeCmds(encodeCmds(new Writer(), [c])), null);
  c.yaw = 0; c.forward = 100; c.pitch = 500; c.slot = 99;
  const [d] = decodeCmds(encodeCmds(new Writer(), [c]))!;
  assert.deepEqual([d.forward, d.pitch, d.slot], [1, 89, -1]);
  const { room } = link({ map: 'de_dust2', mode: 'bomb', difficulty: 'easy', bots: 1, open: false }, 0);
  const conn = [...room.members.keys()][0];
  for (const bad of ['{', 'null', '{"t":"nope"}', '[]']) assert.equal(room.receive(conn, bad), false, bad);
  room.receive(conn, '{"t":"buy","id":"__proto__"}');
  room.receive(conn, '{"t":"chat","text":{"a":1}}');
  room.tick();
});

test('bots make room for humans and come back when they leave', () => {
  const room = new Room('X', map, { map: 'de_dust2', mode: 'bomb', difficulty: 'normal', bots: 5, open: true });
  const conns: Conn[] = Array.from({ length: 10 }, () => ({ send() {} }));
  for (const c of conns) assert.equal(room.join(c, { t: 'join', v: PROTOCOL, name: 'P', team: 'auto' }), null);
  assert.equal(room.sim.players.length, 10);
  assert.ok(room.sim.players.every((p) => !p.isBot));
  assert.equal(new Set(room.sim.players.map((p) => p.name)).size, 10);
  assert.notEqual(room.join({ send() {} }, { t: 'join', v: PROTOCOL, name: 'P', team: 'auto' }), null);
  room.leave(conns[0]);
  assert.equal(room.sim.players.length, 10);
  assert.equal(room.sim.players.filter((p) => p.isBot).length, 1);
  for (let i = 0; i < 600; i++) room.tick();
});

test('radio reaches teammates only, and is validated and rate limited', () => {
  const room = new Room('R', map, { map: 'de_dust2', mode: 'tdm', difficulty: 'normal', bots: 0, open: false });
  const heard: Record<string, number[]> = { a: [], mate: [], foe: [] };
  const conn = (k: string): Conn => ({ send: (d) => { if (typeof d === 'string') { const m = JSON.parse(d); if (m.t === 'radio') heard[k].push(m.n); } } });
  const a = conn('a');
  room.join(a, { t: 'join', v: PROTOCOL, name: 'A', team: 'T' });
  room.join(conn('mate'), { t: 'join', v: PROTOCOL, name: 'B', team: 'T' });
  room.join(conn('foe'), { t: 'join', v: PROTOCOL, name: 'C', team: 'CT' });
  for (let i = 0; i < 400 && !room.sim.players[0].alive; i++) room.tick();
  const go = radioIndex(1, 0);
  assert.equal(RADIO[go], 'Go go go!');
  for (const n of [-1, 1.5, 999, RADIO.length - 1, '1']) room.receive(a, JSON.stringify({ t: 'radio', n }));
  assert.deepEqual(heard.a, []);
  room.receive(a, JSON.stringify({ t: 'radio', n: go }));
  room.receive(a, JSON.stringify({ t: 'radio', n: go }));
  assert.deepEqual(heard, { a: [go], mate: [go], foe: [] });
});

test('a match without bots waits until both teams have a player, and again when one side leaves', () => {
  const room = new Room('W', map, { map: 'de_dust2', mode: 'bomb', difficulty: 'normal', bots: 0, open: true });
  const a: Conn = { send() {} }, b: Conn = { send() {} }, c: Conn = { send() {} }, m = room.sim.match;
  const run = (secs: number) => { for (let i = 0; i < secs * 60; i++) room.tick(); };
  room.join(a, { t: 'join', v: PROTOCOL, name: 'A', team: 'T' });
  run(130);
  assert.deepEqual([m.waiting, m.scoreT, m.scoreCT, m.round], [true, 0, 0, 1], 'no rounds are won against nobody');
  room.join(b, { t: 'join', v: PROTOCOL, name: 'B', team: 'T' });
  run(1);
  assert.ok(m.waiting && room.sim.players.every((p) => p.alive), 'a teammate can walk about too');
  room.join(c, { t: 'join', v: PROTOCOL, name: 'C', team: 'CT' });
  run(1);
  assert.deepEqual([m.waiting, m.phase, m.round], [false, 'freeze', 1]);
  assert.ok(room.sim.players.length === 3 && room.sim.players.every((p) => !p.isBot && p.alive));
  room.leave(c);
  run(130);
  assert.deepEqual([m.waiting, m.scoreT, m.scoreCT], [true, 0, 0]);
});
