import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WEAPONS } from '@sandline/shared/weapons/defs.ts';
import { makeBank, readPack } from '../src/audio/bank.ts';

const file = readFileSync(new URL('../public/assets/sounds/sounds.bin', import.meta.url)), pack = readPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const guns = Object.values(WEAPONS).filter((w) => w.model.kind === 'spray' || w.model.kind === 'pistol' || w.model.kind === 'sniper').map((w) => w.id);

test('sounds: every gun is recorded, and the recordings start at once and fade out', () => {
  assert.equal(guns.length, 7);
  for (const g of guns) for (const n of [`fire:${g}`, `far:${g}`]) assert.ok(pack.some((s) => s.name === n), n);
  let bytes = 0;
  for (const t of new Set(pack.flatMap((s) => s.takes))) {
    const pcm = Array.from(t.pcm), top = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0), first = pcm.findIndex((v) => Math.abs(v) > top * 0.05);
    assert.ok(top > 5000 && top < 32767, `top ${top}`);
    assert.ok(first / t.rate < 0.004, 'a late start would make the gun feel slow');
    assert.ok(Math.abs(pcm[pcm.length - 1]) < top * 0.02, 'a sound that stops dead clicks');
    bytes += pcm.length * 4;
  }
  assert.ok(bytes < 8e6, `${bytes} bytes in the browser`);
});

test('sounds: the same names exist with and without the recordings', () => {
  const names = (b: ReturnType<typeof makeBank>) => [...new Set(b.sounds.map((s) => s.name))].sort(), all = makeBank(8000, pack), plain = makeBank(8000);
  assert.deepEqual(names(all), names(plain));
  assert.equal(names(all).length, all.sounds.length);
  for (const s of [...all.sounds, ...plain.sounds]) assert.ok(s.takes.length > 0 && s.takes.every((t) => t.pcm.length > 0) && s.pitch > 0, s.name);
});
