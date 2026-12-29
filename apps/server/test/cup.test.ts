import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { GameServer } from '../src/game-server.ts';
import { PROTOCOL, decodeSnapshot, type ServerMsg } from '@sandline/shared/net/protocol.ts';

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

test('hosted matches over sockets: two 5v5 matches from one address, and a player comes back', async () => {
  const http = createServer(), game = new GameServer(http);
  http.listen(0);
  await once(http, 'listening');
  const url = `ws://localhost:${(http.address() as AddressInfo).port}/ws`;
  let n = 0;
  const open = async (join: object, id = ++n) => {
    const ws = new WebSocket(url), msgs: ServerMsg[] = [];
    let seen = 0;
    ws.on('message', (d, bin) => { if (bin) seen = decodeSnapshot(d as Buffer).players.length; else msgs.push(JSON.parse(String(d)) as ServerMsg); });
    await once(ws, 'open');
    ws.send(JSON.stringify({ t: 'join', v: PROTOCOL, name: `N${id}`, team: 'auto', key: id.toString(16).padStart(32, '0'), ...join }));
    const last = <T extends ServerMsg['t']>(t: T) => msgs.filter((m) => m.t === t).at(-1) as Of<T> | undefined;
    const wait = async <T>(f: () => T): Promise<NonNullable<T>> => { for (let i = 0; i < 250; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`timed out: ${f}`); };
    return { ws, id, last, wait, seen: () => seen };
  };
  try {
    for (let k = 0; k < 2; k++) {
      const first = await open({ create: { map: 'de_dust2', mode: 'bomb', bots: 5, open: false } });
      const w = await first.wait(() => first.last('welcome'));
      assert.deepEqual([w.options.mode, w.options.bots, w.options.open, w.options.cup], ['bomb', 0, false, true]);
      const all = [first];
      while (all.length < 10) all.push(await open({ room: w.room }));
      for (const c of all) await c.wait(() => c.last('welcome'));
      first.ws.send('{"t":"start"}');
      for (const c of all) await c.wait(() => c.seen() === 9 && c.last('match')?.m.waiting === false);
      const lost = all[4];
      lost.ws.terminate();
      await first.wait(() => first.last('match')!.m.paused);
      const back = await open({ room: w.room }, lost.id);
      assert.equal((await back.wait(() => back.last('welcome'))).id, lost.last('welcome')!.id);
      await first.wait(() => !first.last('match')!.m.paused);
      await back.wait(() => back.seen() === 9);
    }
    assert.deepEqual(game.list(), [], 'private matches are not listed');
  } finally {
    game.close();
    http.closeAllConnections();
    http.close();
  }
});
