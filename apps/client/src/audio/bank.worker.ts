import { makeBank, readPack, type Sound } from './bank.ts';

self.onmessage = async (e: MessageEvent<{ rate: number; url: string }>) => {
  let recorded: Sound[] = [];
  try {
    const res = await fetch(e.data.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    recorded = readPack(await res.arrayBuffer());
  } catch (err) { console.warn('[audio] no recordings, all sounds are synthesized', err); }
  const b = makeBank(e.data.rate, recorded);
  // The takes from the pack are views into one file.
  const own = new Set<ArrayBufferLike>([...b.sounds.flatMap((s) => s.takes.map((t) => t.pcm.buffer)), ...b.reverb.map((s) => s.buffer), b.wind.buffer]);
  (self as unknown as Worker).postMessage(b, [...own] as Transferable[]);
};
