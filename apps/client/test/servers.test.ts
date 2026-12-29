import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { parseTarget, queryServer } from '../src/net/servers.ts';

const at = (t: string) => { const r = parseTarget(t); return r && ('code' in r ? r.code : r.origin + (r.room && ` ${r.room}`)); };

test('servers: codes, IP addresses, names and invite links', () => {
  const cases: [string, string | null][] = [
    ['abcd2', 'ABCD2'], [' 192.168.1.20 ', 'http://192.168.1.20:5290'], ['192.168.1.20:5288', 'http://192.168.1.20:5288'], ['[::1]', 'http://[::1]:5290'], ['localhost', 'http://localhost:5290'],
    ['my-pc.local', 'http://my-pc.local:5290'], ['my-pc:5290', 'http://my-pc:5290'], ['play.example.com', 'https://play.example.com'],
    ['http://192.168.1.20:5290/?room=abcd2', 'http://192.168.1.20:5290 ABCD2'], ['https://play.example.com/?x=1&room=ABCD2', 'https://play.example.com ABCD2'],
    ['', null], ['999.1.1.1', null], ['192.168.1', null], ['1.2.3.4:99999', null], ['someword', null], ['javascript:alert(1)', null], ['a@b.com', null], ['two words', null],
  ];
  for (const [text, want] of cases) assert.equal(at(text), want, text);
});

test('servers: a game server answers, others do not', async () => {
  const http = createServer((_q, r) => r.end('hello')), wss = new WebSocketServer({ noServer: true });
  let game = true;
  http.on('upgrade', (q, s, h) => wss.handleUpgrade(q, s, h, (ws) => ws.send(game ? '{"t":"matches","list":[{"code":"ABCDE","humans":3}]}' : 'something else')));
  http.listen(0);
  await once(http, 'listening');
  const origin = `http://localhost:${(http.address() as AddressInfo).port}`;
  assert.equal((await queryServer(origin))?.matches[0].humans, 3);
  game = false;
  assert.equal(await queryServer(origin), null);
  wss.close(); http.close(); http.closeAllConnections();
  assert.equal(await queryServer(origin), null, 'nothing there');
});
