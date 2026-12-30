import { appendFile, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { buildState, serveStatic } from './static.ts';
import { lanAddresses } from './address.ts';
import { GameServer } from './game-server.ts';

/** Sandline game server: matches over WebSocket on /ws, plus the built client. */
const port = Number(process.env.PORT ?? 5290);
const http = createServer();
/** One line of JSON for each finished tournament match. */
const results = process.env.RESULTS ?? fileURLToPath(new URL('../../../results.jsonl', import.meta.url));
/** What each player's computer is, how the game runs on it and what went wrong there, to find out why it is slow for someone. */
const perfLog = fileURLToPath(new URL('../../../perf.log', import.meta.url)), PERF_MAX = 10_000_000;
let perfSize = 0;
try { perfSize = statSync(perfLog).size; } catch { /* the first line makes it */ }
/** Two files of this size at most: the full one becomes perf.old.log. */
const savePerf = (line: string) => {
  if ((perfSize += Buffer.byteLength(line)) > PERF_MAX) { try { renameSync(perfLog, perfLog.replace(/log$/, 'old.log')); } catch { /* tried again after as much more */ } perfSize = 0; }
  appendFile(perfLog, line, () => { /* it is on screen too */ });
};
const game = new GameServer(http, (r) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...r });
  // Printed too, so the result survives a disk that cannot be written.
  console.log(`[result] ${line}`);
  appendFile(results, line + '\n', (e) => { if (e) console.error('[result] could not be saved', e); });
}, (line) => {
  console.log(`[perf] ${line}`);
  savePerf(`${new Date().toISOString()} ${line}\n`);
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
  void buildState().then((s) => {
    if (s === 'none') console.warn('[server] The game is not built yet, so these addresses show nothing. Run: npm run build');
    if (s === 'old') console.warn('[server] These addresses show an OLD build of the game, slower and without the latest maps. Run: npm run build');
  });
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { game.close(); process.exit(0); });
