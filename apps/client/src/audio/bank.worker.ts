import { makeBank } from './bank.ts';

self.onmessage = (e: MessageEvent<number>) => {
  const b = makeBank(e.data);
  (self as unknown as Worker).postMessage(b, [...b.sounds.flatMap(([, t]) => t.map((s) => s.buffer)), ...b.reverb.map((s) => s.buffer), b.wind.buffer] as Transferable[]);
};
