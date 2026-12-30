import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getMap } from '../src/map/index.ts';
import { NavGrid } from '../src/game/nav.ts';
import { CollisionWorld } from '../src/physics/world.ts';
import { Room, type Conn } from '../src/net/room.ts';
import { NetClient, type Transport } from '../src/net/net-client.ts';
import { findMap, findNamed, parseCommand, sideOf } from '../src/net/commands.ts';
import { PROTOCOL, type RoomOptions, type ServerMsg } from '../src/net/protocol.ts';

const navs = Object.fromEntries((['de_dust2', 'de_foundry'] as const).map((id) => { const m = getMap(id); return [id, new NavGrid(new CollisionWorld(m.brushes), m.spawns.map((s) => s.pos))]; }));
const key = (i: number) => i.toString(16).padStart(32, '0');

function open(more: Partial<RoomOptions>, solo = false) {
  const room = new Room('CMDS', getMap('de_dust2'), { map: 'de_dust2', mode: 'bomb', difficulty: 'normal', bots: 0, open: true, ...more }, navs.de_dust2);
  room.navFor = (id) => navs[id as 'de_dust2'];
  room.solo = solo;
  const run = (secs: number) => { for (let i = 0; i < secs * 60; i++) room.tick(); };
  const join = (i: number, team: 'T' | 'CT' | 'spec' = i % 2 ? 'CT' : 'T') => {
    const msgs: ServerMsg[] = [];
    let closed = '';
    const conn: Conn = { send: (d) => { if (typeof d === 'string') msgs.push(JSON.parse(d) as ServerMsg); }, close: (why) => { closed = why; room.leave(conn); } };
    const enter = () => room.join(conn, { t: 'join', v: PROTOCOL, name: `Player ${'ABCDEFGHIJ'[i]}`, team, key: key(i + 1) });
    assert.equal(enter(), null);
    const say = (text: string) => { run(0.2); assert.ok(room.receive(conn, JSON.stringify({ t: 'chat', text, team: false }))); };
    const heard = () => msgs.filter((m) => m.t === 'chat').at(-1)?.text ?? '';
    return { conn, msgs, enter, say, heard, closed: () => closed };
  };
  return { room, run, join };
}
const cup = () => open({ cup: true });

test('commands: reading a line, a map, a name and a side', () => {
  assert.deepEqual(parseCommand('/map dust 2'), { name: 'map', typed: 'map', arg: 'dust 2' });
  assert.equal(parseCommand('!RR')?.name, 'restart');
  assert.equal(parseCommand('/nonsense')?.name, '');
  for (const talk of ['!', '!!', 'gg /map', '/ 2', '!?!']) assert.equal(parseCommand(talk), null, talk);
  assert.deepEqual(['dust', 'Dust II', 'de_dust2', 'TEMPLE', 'pol', 'office', 'office 2', 'neon', ''].map((t) => findMap(t)?.id), ['de_dust2', 'de_dust2', 'de_dust2', 'de_temple', 'de_polar', 'de_office2', 'de_office2', undefined, undefined]);
  const l = [{ name: 'Ann' }, { name: 'Anna' }, { name: 'Bo' }];
  assert.deepEqual(['ann', 'an', 'nna', 'b', 'x'].map((t) => findNamed(l, t)?.name), ['Ann', undefined, 'Anna', 'Bo', undefined]);
  assert.deepEqual(['T', 'ct', 'spec', 'auto', 'x'].map(sideOf), ['T', 'CT', 'spec', 'auto', null]);
});

test('commands: the host changes the map and the game, everyone keeps side and name', () => {
  const { room, run, join } = cup(), a = join(0), b = join(1), c = join(2);
  c.say('/ready');
  b.say('/map foundry');
  assert.match(b.heard(), /Only the host can use \/map\. The host is Player A/);
  a.say('/map nowhere');
  assert.match(a.heard(), /^Maps: Dust II, Foundry/);
  assert.equal(room.options.map, 'de_dust2');
  a.say('/map foundry');
  assert.deepEqual([room.options.map, room.sim.map.name, room.humans], ['de_foundry', 'de_foundry', 3]);
  assert.deepEqual(room.sim.players.map((p) => `${p.name} ${p.team}`), ['Player A T', 'Player B CT', 'Player C T']);
  for (const p of [a, b, c]) assert.equal(p.msgs.filter((m) => m.t === 'welcome').at(-1)?.options.map, 'de_foundry');
  assert.equal(b.heard(), 'Map changed to Foundry.');
  a.say('/map dust');
  assert.equal(a.heard(), 'Wait a few seconds.');
  run(6);
  a.say('/mode tdm');
  assert.deepEqual([room.sim.match.mode, room.sim.map.name], ['tdm', 'de_foundry']);
  run(6);
  a.say('/mode bomb');
  // The new match is a full one: it starts, and the same host starts it.
  a.say('/start');
  run(0.5);
  assert.deepEqual([room.playing, room.sim.match.phase, room.sim.match.round], [true, 'freeze', 1]);
});

test('commands: a running hosted match is protected, paused, restarted and ended by its host', () => {
  const { room, run, join } = cup(), a = join(0), b = join(1);
  a.say('/start');
  a.say('/map foundry');
  assert.equal(a.heard(), 'The match is being played. Type /warmup first.');
  for (const line of ['/swap', '/move player b t']) { a.say(line); assert.match(a.heard(), /Sides are locked/); }
  for (const line of ['/name Zed', '/rs']) { const old = b.heard(); b.say(line); assert.notEqual(b.heard(), old); }
  assert.ok(room.sim.players.some((p) => p.name === 'Player B'));
  a.say('/pause');
  assert.equal(room.sim.match.pauseBy, 'Player A');
  run(30);
  assert.deepEqual([room.sim.match.phase, room.sim.match.paused], ['freeze', true]);
  assert.equal(room.sim.match.pauseEnds, 0, 'the host may take as long as needed');
  a.say('/resume');
  assert.equal(room.sim.match.pauseBy, '');
  run(8);
  assert.deepEqual([room.sim.match.phase, room.sim.match.paused], ['live', false]);
  room.sim.match.scoreT = 3;
  a.say('/restart');
  assert.deepEqual([room.sim.match.scoreT, room.sim.match.round, room.playing], [0, 1, true]);
  a.say('/warmup');
  run(1);
  assert.deepEqual([room.playing, room.sim.match.waiting], [false, true]);
  a.say('/swap');
  assert.deepEqual(room.sim.players.map((p) => p.team), ['CT', 'T']);
  a.say('/host player b');
  b.say('/start');
  assert.equal(room.playing, true);
});

test('commands: a removed player is out, and may return after a minute', () => {
  const { room, run, join } = cup(), a = join(0), b = join(1);
  join(2);
  b.say('/kick player c');
  assert.equal(room.humans, 3);
  a.say('/start');
  a.say('/kick player');
  assert.match(a.heard(), /No single player matches/);
  a.say('/kick player b');
  assert.equal(b.closed(), 'You were removed from the match');
  assert.deepEqual([room.humans, room.sim.players.some((p) => p.name === 'Player B')], [2, false], 'no seat is kept');
  assert.match(b.enter() ?? '', /You were removed/);
  run(61);
  assert.equal(b.enter(), null);
});

test('commands: where nobody is the host, more than half must agree', () => {
  const { room, run, join } = open({ bots: 2 }), a = join(0), b = join(1), c = join(2);
  a.say('/start');
  assert.match(a.heard(), /only in a match you create/);
  a.say('/map foundry');
  assert.equal(room.options.map, 'de_dust2');
  assert.equal(b.msgs.filter((m) => m.t === 'vote').at(-1)?.text, 'Change map to Foundry?');
  b.say('/no');
  c.say('/no');
  assert.deepEqual([c.heard(), room.options.map], ['Vote failed: Change map to Foundry.', 'de_dust2']);
  a.say('/map foundry');
  a.say('/yes');
  assert.equal(room.options.map, 'de_dust2', 'nobody votes twice');
  b.say('!yes');
  assert.equal(room.options.map, 'de_foundry');
  assert.equal(room.sim.players.filter((p) => p.isBot).length, 1, 'bots fill the places people leave');
  run(6);
  a.say('/mode tdm');
  run(31);
  assert.deepEqual([a.heard(), room.sim.match.mode], ['Vote failed: Change game to team deathmatch.', 'bomb']);
});

test('commands: practice obeys its player', () => {
  const { room, run, join } = open({ bots: 2 }, true), a = join(0);
  a.say('/bots 4');
  assert.equal(room.sim.players.length, 8);
  a.say('/skill hard');
  assert.equal(room.sim.options.difficulty, 'hard');
  a.say('/map foundry');
  assert.deepEqual([room.sim.map.name, room.sim.players.length, room.sim.options.difficulty], ['de_foundry', 8, 'hard']);
  run(2);
  a.say('/bots 99');
  assert.equal(room.sim.players.length, 8);
  a.say('/nonsense');
  assert.match(a.heard(), /Unknown command: \/nonsense/);
});

test('commands: a client moves to the new map with a fresh state', () => {
  const { room } = open({ bots: 1 }, true), worlds = { de_dust2: new CollisionWorld(getMap('de_dust2').brushes), de_foundry: new CollisionWorld(getMap('de_foundry').brushes) };
  const transport: Transport = { onData: null, onClose: null, close() {}, send: (d) => { if (typeof d === 'string' && d.includes('"join"')) room.join(conn, JSON.parse(d)); else room.receive(conn, d); } };
  const conn: Conn = { send: (d) => transport.onData?.(d) };
  let net!: NetClient, moves = 0;
  const link = () => { net = new NetClient(worlds[room.options.map as 'de_dust2'], transport); net.onMoved = (first) => { moves++; link(); transport.onData!(first); }; };
  link();
  net.send({ t: 'join', v: PROTOCOL, name: 'A', team: 'T' });
  for (let i = 0; i < 240; i++) room.tick();
  const first = net, tick = net.snap!.tick;
  net.send({ t: 'chat', text: '/map foundry', team: false });
  for (let i = 0; i < 60; i++) room.tick();
  assert.equal(moves, 1);
  assert.notEqual(net, first);
  assert.ok(net.snap!.tick < tick && net.options!.map === 'de_foundry' && net.alive && net.roster.length === 2);
});
