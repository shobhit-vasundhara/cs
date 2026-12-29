import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { GameServer } from '../src/game-server.ts';
import { PROTOCOL, decodeSnapshot, type ServerMsg } from '@sandline/shared/net/protocol.ts';

test('two clients share a private match by code, see each other and chat', async () => {
  const http = createServer(), game = new GameServer(http);
  http.listen(0);
  await once(http, 'listening');
  const url = `ws://localhost:${(http.address() as AddressInfo).port}/ws`;
  const open = async (join: object) => {
    const ws = new WebSocket(url), msgs: ServerMsg[] = [];
    let snaps = 0, seen = 0;
    ws.on('message', (d, bin) => { if (bin) { snaps++; seen = decodeSnapshot(d as Buffer).players.length; } else msgs.push(JSON.parse(String(d)) as ServerMsg); });
    await once(ws, 'open');
    ws.send(JSON.stringify({ t: 'join', v: PROTOCOL, team: 'auto', ...join }));
    const wait = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(f(), 'timed out'); };
    return { ws, msgs, wait, stats: () => ({ snaps, seen }) };
  };
  try {
    const a = await open({ name: 'Ann', create: { mode: 'tdm', difficulty: 'easy', bots: 0, open: false } });
    await a.wait(() => a.msgs.some((m) => m.t === 'welcome'));
    const w = a.msgs.find((m) => m.t === 'welcome')!;
    assert.deepEqual(game.list(), [], 'private rooms are not listed');
    const b = await open({ name: 'Bo', room: w.room.toLowerCase() });
    await b.wait(() => b.stats().seen === 1 && a.stats().seen === 1);
    b.ws.send(JSON.stringify({ t: 'chat', text: 'hi', team: false }));
    await a.wait(() => a.msgs.some((m) => m.t === 'chat' && m.text === 'hi' && m.from === 'Bo'));
    b.ws.close();
    await a.wait(() => a.stats().seen === 0);
    const bad = await open({ name: 'X', room: 'ZZZZZ' });
    await bad.wait(() => bad.msgs.some((m) => m.t === 'error'));
    a.ws.close();
  } finally {
    game.close();
    http.closeAllConnections();
    http.close();
  }
});
