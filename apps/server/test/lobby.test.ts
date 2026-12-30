import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { GameServer } from '../src/game-server.ts';
import { ipOf, isOwner } from '../src/address.ts';
import { PROTOCOL } from '@sandline/shared/net/protocol.ts';
import type { LobbyClientMsg, LobbyServerMsg } from '@sandline/shared/net/lobby.ts';

type Of<T extends LobbyServerMsg['t']> = Extract<LobbyServerMsg, { t: T }>;

async function withServer(f: (base: string) => Promise<void>, onPerf?: (line: string) => void): Promise<void> {
  const http = createServer(), game = new GameServer(http, null, onPerf);
  http.listen(0);
  await once(http, 'listening');
  try { await f(`ws://localhost:${(http.address() as AddressInfo).port}`); } finally { game.close(); http.closeAllConnections(); http.close(); }
}

async function person(base: string, name: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`${base}/lobby`, { headers }), msgs: LobbyServerMsg[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(String(d)) as LobbyServerMsg));
  await once(ws, 'open');
  const send = (m: LobbyClientMsg) => ws.send(JSON.stringify(m));
  const last = <T extends LobbyServerMsg['t']>(t: T) => msgs.filter((m) => m.t === t).at(-1) as Of<T> | undefined;
  const wait = async <T>(get: () => T | undefined | false): Promise<T> => {
    for (let i = 0; i < 200; i++) { const v = get(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error(`timed out; ${name} got ${JSON.stringify(msgs)}`);
  };
  send({ t: 'hello', name, device: 'Test · Node' });
  const me = await wait(() => last('you'));
  return { ws, msgs, send, last, wait, me };
}

async function joinGame(base: string, join: object) {
  const ws = new WebSocket(`${base}/ws`);
  await once(ws, 'open');
  ws.send(JSON.stringify({ t: 'join', v: PROTOCOL, name: 'x', team: 'auto', ...join }));
  return ws;
}

test('lobby: online list, chat, match status and invites', () => withServer(async (base) => {
  const ann = await person(base, 'Ann'), bo = await person(base, 'Bo');
  await ann.wait(() => ann.last('people')?.total === 2);
  bo.send({ t: 'chat', text: 'anyone up?' });
  assert.equal((await ann.wait(() => ann.last('chat'))).from, 'Bo');

  ann.send({ t: 'invite', to: bo.me.id });
  await ann.wait(() => ann.last('note')?.text === 'Join a match first.');
  assert.equal(bo.last('invite'), undefined);

  const game = await joinGame(base, { name: 'Ann', lobby: ann.me.key, create: { mode: 'tdm', difficulty: 'easy', bots: 0, open: false } });
  const status = await bo.wait(() => bo.last('people')?.list.find((p) => p.id === ann.me.id && p.playing));
  assert.equal(status.code, undefined, 'a private code is not published');
  ann.send({ t: 'invite', to: bo.me.id });
  const inv = await bo.wait(() => bo.last('invite'));
  assert.equal(inv.from, 'Ann');
  assert.equal(inv.code.length, 5);
  bo.send({ t: 'decline', to: ann.me.id });
  await ann.wait(() => ann.last('note')?.text === 'Bo declined your invite. You can invite again.');
  assert.deepEqual(ann.msgs.filter((x) => x.t === 'invited').map((x) => x.state), ['sent', 'no']);

  // After a refusal the next invite goes out at once, as often as wanted. One that is still open is not doubled.
  const got = () => bo.msgs.filter((x) => x.t === 'invite').length;
  ann.send({ t: 'invite', to: bo.me.id });
  await bo.wait(() => got() === 2);
  ann.send({ t: 'invite', to: bo.me.id });
  await ann.wait(() => ann.last('note')?.text === 'Bo already has your invite.');
  assert.equal(got(), 2);
  bo.send({ t: 'decline', to: ann.me.id });
  await ann.wait(() => ann.msgs.filter((x) => x.t === 'invited' && x.state === 'no').length === 2);
  ann.send({ t: 'invite', to: bo.me.id });
  await bo.wait(() => got() === 3);

  game.close();
  await bo.wait(() => bo.last('people')?.list.some((p) => p.id === ann.me.id && !p.playing));
  ann.ws.close();
  await bo.wait(() => bo.last('people')?.total === 1);
}));

test('lobby: a new open match is announced once with its code, a private one never', () => withServer(async (base) => {
  const ann = await person(base, 'Ann'), bo = await person(base, 'Bo');
  const create = (open: boolean) => joinGame(base, { name: 'Ann', lobby: ann.me.key, create: { map: 'de_polar', mode: 'bomb', difficulty: 'easy', bots: 0, open } });
  const hidden = await create(false);
  await bo.wait(() => bo.last('people')?.list.some((p) => p.id === ann.me.id && p.playing));
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(bo.last('opened'), undefined);
  hidden.close();
  await bo.wait(() => bo.last('people')?.list.some((p) => p.id === ann.me.id && !p.playing));

  const g = await create(true), m = (await bo.wait(() => bo.last('opened'))).match;
  assert.deepEqual([m.title, m.map, m.code.length], ["Ann's match", 'de_polar', 5]);
  const h = await joinGame(base, { name: 'Bo', lobby: bo.me.key, room: m.code });
  await bo.wait(() => bo.last('matches')?.list[0]?.humans === 2);
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(bo.msgs.filter((x) => x.t === 'opened').length, 1);
  assert.equal(ann.last('opened'), undefined, 'whoever is in the match needs no invitation to it');
  g.close(); h.close();
}));

test('match: the host changes the map by chat, and the server list follows', () => withServer(async (base) => {
  const ann = await person(base, 'Ann'), got: { t: string; options?: { map: string } }[] = [];
  const g = await joinGame(base, { name: 'Ann', lobby: ann.me.key, create: { map: 'de_dust2', mode: 'bomb', difficulty: 'easy', bots: 0, open: true } });
  g.on('message', (d, binary) => { if (!binary) got.push(JSON.parse(String(d))); });
  await ann.wait(() => ann.last('matches')?.list[0]?.map === 'de_dust2');
  g.send(JSON.stringify({ t: 'chat', text: '/map foundry', team: false }));
  await ann.wait(() => ann.last('matches')?.list[0]?.map === 'de_foundry');
  assert.equal(got.filter((m) => m.t === 'welcome').at(-1)?.options?.map, 'de_foundry');
  assert.equal(ann.last('people')?.list[0].playing, true, 'nobody was thrown out');
  g.close();
}));

test('lobby: open matches are listed, chat is rate limited', () => withServer(async (base) => {
  const ann = await person(base, 'Ann');
  const g = await joinGame(base, { name: 'Ann', lobby: ann.me.key, mode: 'bomb' });
  const m = await ann.wait(() => ann.last('matches')?.list[0]);
  assert.equal(m.title, "Ann's match");
  assert.deepEqual([m.humans, m.bots, m.max], [1, 9, 10]);
  for (let i = 0; i < 8; i++) ann.send({ t: 'chat', text: `line ${i}` });
  await ann.wait(() => ann.last('note')?.text === 'You are writing too fast.');
  assert.equal(ann.msgs.filter((x) => x.t === 'chat').length, 5);
  g.close();
}));

test('lobby: a created match has no bots, whatever the client asks for', () => withServer(async (base) => {
  const ann = await person(base, 'Ann');
  const g = await joinGame(base, { name: 'Ann', lobby: ann.me.key, create: { mode: 'bomb', difficulty: 'hard', bots: 5, open: true } });
  const m = await ann.wait(() => ann.last('matches')?.list[0]);
  assert.deepEqual([m.humans, m.bots], [1, 0]);
  g.close();
}));

test('lobby: player addresses reach only the host', () => withServer(async (base) => {
  const host = await person(base, 'Host');
  const guest = await person(base, 'Guest', { 'x-forwarded-for': '1.1.1.1, 192.168.1.20' });
  assert.equal(host.me.owner, true);
  assert.equal(guest.me.owner, false);
  assert.equal(guest.me.lan, undefined);
  await host.wait(() => host.last('people')?.list.find((p) => p.name === 'Guest' && p.ip === '192.168.1.20'));
  await guest.wait(() => guest.last('people')?.total === 2);
  assert.ok(!JSON.stringify(guest.msgs).includes('"ip"'));
}));

test('address: forwarded headers count only from this machine; other sites are not the host', () => {
  const req = (remoteAddress: string, headers: Record<string, string>) => ({ socket: { remoteAddress }, headers } as unknown as IncomingMessage);
  assert.equal(ipOf(req('203.0.113.9', { 'x-forwarded-for': '127.0.0.1' })), '203.0.113.9');
  assert.equal(ipOf(req('::ffff:127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 10.0.0.4' })), '10.0.0.4');
  assert.ok(isOwner(req('::1', { host: 'localhost:5290', origin: 'http://localhost:5290' })));
  assert.ok(!isOwner(req('::1', { host: 'localhost:5290', origin: 'https://evil.example' })));
  assert.ok(!isOwner(req('127.0.0.1', { host: 'evil.example' })));
  assert.ok(!isOwner(req('203.0.113.9', { host: 'localhost:5290' })));
});

test('lobby: a match keeps the map it was opened with, and Play now stays on the chosen map', () => withServer(async (base) => {
  const ann = await person(base, 'Ann'), open: WebSocket[] = [];
  const maps = async (n: number) => (await ann.wait(() => { const l = ann.last('matches')?.list; return l?.length === n && l; })).map((m) => m.map).sort();
  open.push(await joinGame(base, { create: { map: 'de_foundry', mode: 'bomb', difficulty: 'easy', bots: 0, open: true } }));
  assert.deepEqual(await maps(1), ['de_foundry']);
  // Nobody is on this map yet, so Play now opens a match there instead of joining the other one.
  open.push(await joinGame(base, { mode: 'bomb', map: 'de_dust2' }));
  assert.deepEqual(await maps(2), ['de_dust2', 'de_foundry']);
  open.push(await joinGame(base, { mode: 'tdm', map: '../../etc' }));
  assert.deepEqual(await maps(3), ['de_dust2', 'de_dust2', 'de_foundry']);
  open.push(await joinGame(base, { mode: 'bomb', map: 'de_foundry' }));
  await ann.wait(() => ann.last('matches')?.list.some((m) => m.map === 'de_foundry' && m.humans === 2));
  for (const g of open) g.close();
}));

test('lobby: how the game runs for a player goes to the host log only, and not too often', async () => {
  const lines: string[] = [];
  await withServer(async (base) => {
    const ann = await person(base, 'Ann'), bo = await person(base, 'Bo');
    for (let i = 0; i < 45; i++) ann.send({ t: 'perf', text: `60 fps\n${i}` });
    ann.send({ t: 'perf', text: { a: 1 } as unknown as string });
    ann.send({ t: 'chat', text: 'done' });
    await bo.wait(() => bo.last('chat'));
    assert.deepEqual(lines, Array.from({ length: 40 }, (_, i) => i).map((i) => `Ann (Test · Node): 60 fps${i}`));
    assert.ok(!bo.msgs.some((m) => JSON.stringify(m).includes('fps')));
  }, (l) => lines.push(l));
});
