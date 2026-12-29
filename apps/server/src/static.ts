import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../client/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.md': 'text/plain; charset=utf-8',
};

const SOURCES = ['../../client/src', '../../client/public', '../../client/index.html', '../../../packages/shared/src'].map((p) => fileURLToPath(new URL(p, import.meta.url)));

/** Whether the built client is there, and newer than everything it is made from. */
export async function buildState(): Promise<'none' | 'old' | 'fresh'> {
  const at = (await stat(join(ROOT, 'index.html')).catch(() => null))?.mtimeMs;
  if (!at) return 'none';
  const newer = async (path: string): Promise<boolean> => {
    const s = await stat(path).catch(() => null);
    if (!s) return false;
    if (!s.isDirectory()) return s.mtimeMs > at;
    for (const name of await readdir(path)) if (!name.startsWith('.') && await newer(join(path, name))) return true;
    return false;
  };
  for (const p of SOURCES) if (await newer(p)) return 'old';
  return 'fresh';
}

/** Serve the built client. Paths that escape the build folder are refused. */
export async function serveStatic(urlPath: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const fail = (code: number, text: string) => { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(text); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Method not allowed');
  let file: string;
  try { file = normalize(join(ROOT, decodeURIComponent(urlPath))); } catch { return fail(400, 'Bad path'); }
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return fail(403, 'Forbidden');
  if (urlPath.endsWith('/')) file = join(file, 'index.html');
  try {
    const s = await stat(file);
    if (!s.isFile()) return fail(404, 'Not found');
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': s.size, 'x-content-type-options': 'nosniff',
      // Hashed bundles never change; everything else revalidates daily.
      'cache-control': file.includes(`${sep}assets${sep}index-`) ? 'public, max-age=31536000, immutable' : file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400',
    });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    fail(404, urlPath === '/' ? 'Client not built yet. Run: npm run build' : 'Not found');
  }
}
