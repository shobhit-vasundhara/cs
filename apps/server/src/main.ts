import { appendFile } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { serveStatic } from './static.ts';
import { lanAddresses } from './address.ts';
import { GameServer } from './game-server.ts';

/** Sandline game server: matches over WebSocket on /ws, plus the built client. */
const port = Number(process.env.PORT ?? 5290);
const http = createServer();
/** One line of JSON for each finished tournament match. */
const results = process.env.RESULTS ?? fileURLToPath(new URL('../../../results.jsonl', import.meta.url));
const game = new GameServer(http, (r) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...r });
  // Printed too, so the result survives a disk that cannot be written.
  console.log(`[result] ${line}`);
  appendFile(results, line + '\n', (e) => { if (e) console.error('[result] could not be saved', e); });
});
http.on('request', (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/api/rooms') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(game.list()));
  } else void serveStatic(path, req, res);
});
http.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT to another one.` : e);
  process.exit(1);
});
http.listen(port, () => {
  console.log(`[server] http://localhost:${port}`);
  for (const ip of lanAddresses()) console.log(`[server] on your network: http://${ip}:${port}`);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { game.close(); process.exit(0); });
