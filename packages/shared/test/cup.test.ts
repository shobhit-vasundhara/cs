import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDust } from '../src/map/de-dust.ts';
import { NavGrid } from '../src/game/nav.ts';
import { CollisionWorld } from '../src/physics/world.ts';
import { RULES } from '../src/game/rules.ts';
import { Room, type Conn, type MatchResult } from '../src/net/room.ts';
import { PROTOCOL, type RoomOptions, type ServerMsg } from '../src/net/protocol.ts';

const map = buildDust(), nav = new NavGrid(new CollisionWorld(map.brushes), map.spawns.map((s) => s.pos));
const key = (i: number) => i.toString(16).padStart(32, '0');

function cup(more: Partial<RoomOptions> = {}) {
  const room = new Room('CUP', map, { map: 'de_dust2', mode: 'bomb', difficulty: 'normal', bots: 0, open: false, cup: true, ...more }, nav);
  const results: MatchResult[] = [];
  room.onResult = (r) => results.push(r);
  const join = (i: number, team: 'T' | 'CT' | 'auto' | 'spec', k = key(i)) => {
    const msgs: ServerMsg[] = [];
    let closed = '';
    const conn: Conn = { send: (d) => { if (typeof d === 'string') msgs.push(JSON.parse(d) as ServerMsg); }, close: (why) => { closed = why; } };
    const err = room.join(conn, { t: 'join', v: PROTOCOL, name: `P${i}`, team, key: k });
    return { conn, msgs, err, closed: () => closed, say: (m: object) => room.receive(conn, JSON.stringify(m)) };
  };
  const run = (secs: number) => { for (let i = 0; i < secs * 60; i++) room.tick(); };
  const named = (n: string) => room.sim.players.find((p) => p.name === n)!;
  /** Ten players in the first freeze time. */
  const start = () => {
    const all = Array.from({ length: 10 }, (_, i) => join(i, i < 5 ? 'T' : 'CT'));
    for (const c of all) assert.equal(c.err, null);
    all[0].say({ t: 'start' });
    run(0.1);
    assert.deepEqual([room.playing, room.sim.match.waiting, room.sim.match.phase, room.sim.match.round], [true, false, 'freeze', 1]);
    return all;
  };
  return { room, m: room.sim.match, results, join, run, named, start };
}

test('hosted match: the creator alone starts it, with any number on each side', () => {
  const { room, m, join, run } = cup();
  const a = join(0, 'T');
  run(130);
  a.say({ t: 'start' });
  assert.ok(!room.playing && m.waiting, 'not against nobody');
  const b = join(1, 'CT'), c = join(2, 'CT');
  for (const x of [b, c]) x.say({ t: 'ready', on: true });
  run(130);
  b.say({ t: 'start' });
  assert.deepEqual([room.playing, m.waiting, m.scoreT + m.scoreCT], [false, true, 0], 'only the creator can');
  a.say({ t: 'start' });
  run(1);
  assert.deepEqual([room.playing, m.waiting, m.phase, m.round], [true, false, 'freeze', 1]);
  // Latecomers fill free seats, up to five a side.
  for (let i = 3; i < 10; i++) assert.equal(join(i, 'auto').err, null);
  assert.deepEqual(['T', 'CT'].map((s) => room.sim.players.filter((p) => p.team === s).length), [5, 5]);
  assert.notEqual(join(10, 'auto').err, null, 'no eleventh player');
});

test('hosted match: while the creator is gone someone else can start it', () => {
  const { room, join, run } = cup();
  const a = join(0, 'T'), b = join(1, 'T'), c = join(2, 'CT');
  room.leave(a.conn);
  c.say({ t: 'start' });
  assert.ok(!room.playing);
  const back = join(0, 'spec');
  assert.equal(back.err, null);
  b.say({ t: 'start' });
  assert.ok(!room.playing, 'the creator is back and decides again, also as a spectator');
  back.say({ t: 'start' });
  run(1);
  assert.ok(room.playing);
});

test('hosted match: deathmatch works the same way', () => {
  const { room, m, results, join, run } = cup({ mode: 'tdm' });
  const a = join(0, 'T'), b = join(1, 'CT');
  a.say({ t: 'start' });
  run(5);
  assert.ok(room.playing && !m.waiting);
  room.leave(b.conn);
  run(5);
  assert.equal(join(1, 'auto').err, null);
  run(1);
  assert.ok(room.sim.players.length === 2 && room.sim.players.every((p) => p.alive));
  run(RULES.tdmTime);
  assert.equal(results.length, 0, 'level: the next kill wins');
  run(RULES.tdmExtra);
  assert.deepEqual(results.map((r) => r.winner), ['']);
  run(RULES.matchEnd);
  assert.deepEqual([room.playing, m.waiting], [false, true]);
});

test('hosted match: sides are locked and strangers do not get a kept seat', () => {
  const { room, join, run, start } = cup();
  const all = start();
  run(8);
  for (const team of ['CT', 'spec', 'auto']) all[0].say({ t: 'team', team });
  assert.deepEqual([room.sim.players[0].team, room.sim.players[0].spec], ['T', false]);
  room.leave(all[3].conn);
  assert.notEqual(join(20, 'auto').err, null, 'an unknown key does not get the empty seat');
  assert.notEqual(join(20, 'T', '').err, null);
  assert.notEqual(join(20, 'spec').err, null, 'no spectators unless allowed');
  assert.equal(join(0, 'spec').err, null, 'the creator may always watch');
  assert.equal(room.sim.players.filter((p) => !p.spec).length, 10);
});

test('hosted match: a lost player keeps seat, money and score; the match waits in freeze time', () => {
  const { room, m, join, run, named, start } = cup();
  const all = start(), p = named('P2');
  run(8);
  p.money = 5000; p.kills = 3; p.lastSeq = 9999;
  room.leave(all[2].conn);
  assert.ok(p.away && !p.alive);
  assert.equal(m.paused, false, 'the running round is played on');
  run(RULES.round + RULES.roundEnd);
  assert.deepEqual([m.phase, m.paused, m.round], ['freeze', true, 2]);
  const ends = m.pauseEnds;
  assert.ok(ends > room.sim.time && ends <= room.sim.time + RULES.cupPause, 'everyone can see how long the wait is at most');
  run(60);
  assert.ok(Math.abs(m.pauseEnds - ends) < 0.5);
  assert.equal(m.phase, 'freeze');
  const back = join(2, 'auto');
  assert.equal(back.err, null);
  assert.equal(room.sim.players.length, 10);
  assert.ok(p.alive && !p.away && p.kills === 3 && p.money >= 5000 && p.team === 'T');
  assert.equal(p.lastSeq, 0, 'commands of the new page are accepted');
  run(1);
  assert.deepEqual([m.paused, m.pauseEnds], [false, 0]);
  assert.ok(m.endsAt - room.sim.time > RULES.freeze - 1.5, 'time to buy after the pause');
  run(6);
  assert.equal(m.phase, 'live');
});

test('hosted match: losing the connection while buying costs nothing', () => {
  const { room, m, join, run, named, start } = cup();
  const all = start(), p = named('P7');
  p.money = 5000;
  assert.ok(room.sim.buy(p, 'm4a1') && room.sim.buy(p, 'vesthelm'));
  const money = p.money;
  room.leave(all[7].conn);
  run(20);
  assert.equal(join(7, 'auto').err, null);
  assert.deepEqual([p.armory.slots[0]?.id, p.armor, p.helmet, p.money, m.items.length], ['m4a1', 100, true, money, 0]);
  // The bomb must not disappear with its carrier.
  const carrier = m.bomb.carrier;
  room.leave(all[carrier].conn);
  assert.equal(m.bomb.state, 'dropped');
});

test('hosted match: the pause runs out, and joining from a second page takes over the seat', () => {
  const { room, m, join, run, start } = cup();
  const all = start();
  room.leave(all[9].conn);
  run(RULES.cupPause - 5);
  assert.ok(m.paused);
  run(12);
  all[1].say({ t: 'ping', c: 1 });
  assert.deepEqual([m.paused, m.phase], [false, 'live'], 'play goes on four against five');
  assert.notEqual(join(1, 'auto').err, null, 'a page that still talks keeps its seat');
  for (let i = 0; i < 3 * 60; i++) { room.tick(); for (const c of all) if (c !== all[1]) c.say({ t: 'ping', c: 1 }); }
  const again = join(1, 'auto');
  assert.equal(again.err, null);
  assert.notEqual(all[1].closed(), '');
  room.leave(all[1].conn); // the old socket closes afterwards and must not remove anyone
  assert.equal(room.humans, 9);
  assert.ok(!room.sim.players.find((p) => p.name === 'P1')!.away);
});

test('hosted match: when everybody is cut off the score survives', () => {
  const { room, m, join, run, start } = cup();
  const all = start();
  run(RULES.freeze + RULES.round + 2);
  assert.equal(m.scoreCT, 1);
  for (const c of all) room.leave(c.conn);
  assert.deepEqual([room.humans, room.playing], [0, true]);
  run(400);
  assert.equal(m.scoreCT, 1, 'nobody wins rounds against nobody');
  for (let i = 0; i < 10; i++) assert.equal(join(i, 'auto').err, null);
  run(3);
  assert.deepEqual([m.scoreCT, m.scoreT, m.paused, room.sim.players.length], [1, 0, false, 10]);
});

test('hosted match: overtime ends when a side is two rounds ahead, others end at eight', () => {
  const { m, results, run, room, start } = cup();
  start();
  const lead = (T: number, CT: number, round: number) => { Object.assign(m, { scoreT: T, scoreCT: CT, round }); };
  lead(7, 6, 14);
  run(RULES.freeze + RULES.round + RULES.roundEnd + 2);
  // 7 to 7: switched for overtime, with money for everything.
  assert.deepEqual([m.scoreT, m.scoreCT, m.round, m.phase, results.length], [7, 7, 15, 'freeze', 0]);
  assert.ok(room.sim.players.every((p) => p.money === RULES.overtimeMoney));
  lead(7, 8, 16);
  run(RULES.freeze + RULES.round + RULES.roundEnd + 2);
  assert.deepEqual(results.map((r) => [r.score, r.winner]), [[{ T: 7, CT: 9 }, 'CT']]);
});

test('hosted match: a whole match with half time gives one result and returns to warm-up', () => {
  const { room, m, results, run, named, start } = cup();
  start();
  // Nobody moves, so the defenders win every round: 7 to 0, sides switch, 7 to 7. In overtime they switch every round, so
  // nobody gets two ahead, and after three pairs of rounds the next one decides.
  for (let i = 0; i < 2900 && !results.length; i++) run(1);
  assert.equal(results.length, 1);
  assert.deepEqual([results[0].score, results[0].winner, m.round], [{ T: 10, CT: 11 }, 'CT', 21]);
  assert.equal(results[0].players.length, 10);
  run(RULES.matchEnd + 1);
  assert.deepEqual([room.playing, m.waiting, m.scoreT, m.scoreCT, named('P0').ready], [false, true, 0, 0, false]);
  assert.equal(results.length, 1);
});

test('hosted match: players do not hear spectators during the match', () => {
  const { join, run, start } = cup({ watch: true });
  const all = start(), spec = join(30, 'spec');
  assert.equal(spec.err, null);
  run(1);
  spec.say({ t: 'chat', text: 'two at B', team: false });
  const heard = (c: { msgs: ServerMsg[] }) => c.msgs.some((x) => x.t === 'chat' && x.text === 'two at B');
  assert.ok(heard(spec));
  assert.ok(!all.some(heard));
});
