import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDust } from '@sandline/shared/map/de-dust.ts';
import { GameSim } from '@sandline/shared/game/sim.ts';
import type { TeamId } from '@sandline/shared/game/rules.ts';
import { BuyMenu } from '../src/ui/buy-menu.ts';

const map = buildDust();

/** The menu on a stand-in element, wired to a real match. `sync` is the arrival of the server's answer. */
function shop(team: TeamId, money: number, mode: 'bomb' | 'tdm' = 'bomb') {
  const sim = new GameSim(map, { mode, difficulty: 'normal', botsShoot: false } as ConstructorParameters<typeof GameSim>[1]);
  const p = sim.addPlayer('A', team, false);
  sim.addPlayer('B', team === 'T' ? 'CT' : 'T', false);
  if (mode === 'bomb') sim.startRound();
  p.money = money;
  const el = { innerHTML: '', addEventListener() {}, classList: { toggle() {} }, querySelector: () => null };
  const menu = new BuyMenu(el as unknown as HTMLElement), queue: (() => void)[] = [], notes: string[] = [];
  menu.onBuy = (id) => queue.push(() => sim.buy(p, id));
  menu.onSell = (id) => queue.push(() => sim.sell(p, id));
  menu.onNote = (text) => notes.push(text);
  const sync = () => {
    for (const f of queue.splice(0)) f();
    menu.update({ money: p.money, team, free: mode === 'tdm', armory: p.armory, armor: p.armor, helmet: p.helmet, kit: p.kit, left: 20 });
  };
  sync();
  menu.show(true);
  sync();
  return { p, el, menu, notes, sync, last: () => notes[notes.length - 1] };
}

test('buy menu: a purchase is reported with its price once the server has made it', () => {
  const s = shop('CT', 5000);
  s.menu.click('m4a1', false);
  assert.equal(s.notes.length, 0, 'not before the answer');
  s.sync();
  assert.equal(s.last(), 'Bought M4A1 for $3,100.');
  assert.match(s.el.innerHTML, /-\$3,100/);
  assert.match(s.el.innerHTML, /data-n="sell:m4a1"/);
  s.menu.click('awp', false);
  s.sync();
  assert.equal(s.p.armory.slots[0]?.id, 'awp', 'the unused rifle pays for part of it');
  assert.equal(s.last(), 'Bought AWP for $4,750. Sold M4A1 for $3,100.');
  assert.equal(s.p.money, 250);
  s.menu.click('sell:awp', false);
  s.sync();
  assert.equal(s.last(), 'Sold AWP for $4,750.');
  assert.equal(s.p.money, 5000);
});

test('buy menu: quick clicks cannot spend the same money twice', () => {
  const s = shop('CT', 700);
  s.menu.click('vest', false);
  s.menu.click('deagle', false);
  assert.equal(s.last(), 'Not enough money: Desert Eagle costs $650, you need $600 more.');
  s.sync();
  assert.equal(s.last(), 'Bought Kevlar Vest for $650.');
  assert.equal(s.p.money, 50);
  s.p.money = 1000;
  s.sync();
  for (let i = 0; i < 3; i++) s.menu.click('flash', false);
  assert.equal(s.last(), 'You cannot carry more than 2 of those.');
  s.menu.click('vesthelm', false);
  s.sync();
  assert.equal(s.last(), 'Bought Flashbang x2 and Helmet for $750.');
  assert.equal(s.p.money, 250);
  s.menu.click('vest', true);
  assert.equal(s.last(), 'Sell the helmet first.');
});

test('buy menu: used and older things cannot be sold', () => {
  const s = shop('T', 9000);
  s.menu.click('glock', true);
  assert.equal(s.last(), 'You can only sell what you bought this round.');
  s.menu.click('ak47', false);
  s.sync();
  s.p.armory.slots[0]!.clip--;
  s.sync();
  s.menu.click('ak47', true);
  assert.equal(s.last(), 'You have used it, so it cannot be sold.');
  assert.doesNotMatch(s.el.innerHTML, /sell:ak47/);
});

test('buy menu: keys, auto-buy and repeating the last round', () => {
  const s = shop('CT', 16000);
  s.menu.press('4'); s.menu.press('3');
  s.sync();
  assert.equal(s.last(), 'Bought Defuse Kit for $200.');
  s.menu.auto();
  s.sync();
  assert.equal(s.last(), 'Bought M4A1 and Kevlar + Helmet for $4,100.');
  s.menu.auto();
  assert.equal(s.last(), 'Auto-buy found nothing you need and can pay for.');
  s.p.armory.slots[0]!.reserve = 20;
  s.sync();
  s.menu.press('5');
  s.sync();
  assert.equal(s.last(), 'Bought M4A1 ammo for $180.');
  assert.equal(s.p.money, 16000 - 200 - 4100 - 180);
  s.menu.newRound();
  s.p.armor = 0; s.p.helmet = false; s.p.armory.slots[0] = null;
  s.sync();
  s.menu.again();
  s.sync();
  assert.equal(s.last(), 'Bought M4A1 and Kevlar + Helmet for $4,100.');
});

test('buy menu: deathmatch shows no prices', () => {
  const s = shop('T', 800, 'tdm');
  assert.doesNotMatch(s.el.innerHTML, /\$\d/);
  s.menu.click('awp', false);
  s.sync();
  assert.equal(s.last(), 'You now have: AWP.');
});
