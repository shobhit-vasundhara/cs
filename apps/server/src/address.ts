import type { IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';

const LOOPBACK = /^(127\.|::1$)/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const plain = (ip: string) => ip.trim().replace(/^::ffff:/, '');

/**
 * Address of the player. A proxy on this machine (Vite, nginx, a tunnel)
 * connects from loopback and appends the real address to X-Forwarded-For, so
 * only then is the header believed, and only its last entry: earlier ones come
 * from the client.
 */
export function ipOf(req: IncomingMessage): string {
  const socket = plain(req.socket.remoteAddress ?? '');
  const fwd = req.headers['x-forwarded-for'];
  if (!LOOPBACK.test(socket) || !fwd) return socket;
  return plain(String(fwd).split(',').at(-1)!) || socket;
}

/**
 * True for a page opened on the machine that runs the server. Only that person
 * is shown other players' addresses, so all three signs must agree: address,
 * Host header, and (for browsers) an Origin matching the host, which stops
 * other websites open on the same machine from asking.
 */
export function isOwner(req: IncomingMessage): boolean {
  const host = req.headers.host ?? '', origin = req.headers.origin;
  if (!LOOPBACK.test(ipOf(req)) || !LOCAL_HOST.test(host)) return false;
  return !origin || origin.replace(/^https?:\/\//, '') === host;
}

/** This machine's addresses on the local network. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces()).flat().filter((l) => l && l.family === 'IPv4' && !l.internal).map((l) => l!.address);
}
