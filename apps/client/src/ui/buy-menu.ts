import { AMMO, BUY_ITEMS, GRENADES, HELMET_PRICE, WEAPONS, type BuyId, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import type { ArmoryState } from '@sandline/shared/weapons/weapon-sim.ts';
import { RULES, type TeamId } from '@sandline/shared/game/rules.ts';

/** What the player has, as far as buying goes. `free`: deathmatch, nothing costs money. `left`: seconds until the shop closes, Infinity when it does not. */
export interface Wallet { money: number; team: TeamId; free: boolean; armory: ArmoryState; armor: number; helmet: boolean; kit: boolean; left: number }

/** Columns in the order of their number keys. Ammo has the two keys after them. */
const COLUMNS: readonly { title: string; items: readonly BuyId[] }[] = [
  { title: 'Pistols', items: ['glock', 'usp', 'deagle'] },
  { title: 'Main guns', items: ['mp5', 'ak47', 'm4a1', 'awp'] },
  { title: 'Grenades', items: ['flash', 'he', 'smoke'] },
  { title: 'Equipment', items: ['vest', 'vesthelm', 'kit'] },
];
const EQUIPMENT = 3;
const AMMO_KEY = COLUMNS.length + 1;
const ABOUT: Partial<Record<BuyId, string>> = {
  glock: 'The Terrorists start with it. Large magazine, low damage.',
  usp: 'The Counter-Terrorists start with it. Accurate, with a small magazine.',
  deagle: 'Hits very hard, but holds only 7 rounds.',
  mp5: 'Cheap and light. Best at short range.',
  ak47: 'High damage and strong recoil.',
  m4a1: 'Fires fast and is easier to control than the AK-47.',
  awp: 'One hit to the body kills. Heavy, and slow between shots.',
  flash: 'Blinds and deafens. You can carry two.',
  he: 'Explodes and hurts everyone close by.',
  smoke: 'Makes a cloud that blocks the view for a while.',
  vest: 'Protects your body from bullets and blasts, but not your head.',
  vesthelm: 'Protects your body and your head.',
  kit: `Defuse the bomb in ${RULES.defuseTimeKit} seconds instead of ${RULES.defuseTime}.`,
};
const HELMET_ICON = '<path d="M4 11a8 8 0 0 1 16 0v3H4zM6 16h12l-1 5H7z"/>';
const GEAR_ICON: Partial<Record<BuyId, string>> = {
  vest: '<path d="M7 2l3 2h4l3-2 3 3-1 6 1 11H4l1-11-1-6z"/>',
  vesthelm: '<path d="M7.5 6.5a4.5 4.5 0 0 1 9 0V8h-9zM7 9.5l3 1.5h4l3-1.5 2.5 2.3-.9 4.2.9 7h-15l.9-7-.9-4.2z"/>',
  kit: '<path d="M5 2l6 8-2 2-6-7zM19 2l-6 8 2 2 6-7zM9 12l3-1 3 1 3 9-3 1-3-7-3 7-3-1z"/>',
};
/** Rifle first, then the ammo and armor that are left to buy. */
const AUTOBUY: readonly BuyId[] = ['m4a1', 'ak47', 'mp5', 'primammo', 'secammo', 'vesthelm', 'vest', 'kit'];
/** Milliseconds: how long to wait for the server's answer, and how long a message and the mark on a new item stay. */
const ANSWER = 2500, NOTE = 4000, FRESH = 1400;

interface Bought { id: BuyId; name: string; price: number }
/** Asked of the server and not answered yet. Done once the player has `want` of it: at least when buying, at most when selling. */
interface Asked extends Bought { sell: boolean; amount: number; want: number; until: number }

const isGun = (id: BuyId): id is WeaponId => id in WEAPONS && WEAPONS[id as WeaponId].slot < 2;
const isAmmo = (id: BuyId) => id === 'primammo' || id === 'secammo';
const item = (id: BuyId) => BUY_ITEMS.find((i) => i.id === id)!;
const nade = (id: BuyId) => (GRENADES as readonly string[]).indexOf(id);
/** How many of it one player can have. */
const most = (id: BuyId) => { const m = id in WEAPONS ? WEAPONS[id as WeaponId].model : null; return m?.kind === 'grenade' ? m.maxCarry : 1; };
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
const sum = (l: readonly Bought[]) => l.reduce((n, b) => n + b.price, 0);
/** "M4A1, Flashbang x2 and Defuse Kit" */
const names = (l: readonly Bought[]) => {
  const n = new Map<string, number>();
  for (const b of l) n.set(b.name, (n.get(b.name) ?? 0) + 1);
  const s = [...n].map(([name, k]) => (k > 1 ? `${name} x${k}` : name));
  return s.length > 1 ? `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}` : s[0] ?? '';
};
/** Lets a CSS animation go on where it was when the menu is drawn again. */
const since = (now: number, at: number) => `animation-delay:-${Math.round(now - at)}ms`;

/**
 * Buy screen: every item at once as a card, sorted in columns, with what was bought this round below.
 * Click buys, right click sells what was bought this round and not used. By keyboard: the number of a
 * column, then the number of an item. It stays open. A purchase counts, and is reported, once the
 * server's answer shows it.
 */
export class BuyMenu {
  open = false;
  onBuy: (id: BuyId) => void = () => {};
  onSell: (id: BuyId) => void = () => {};
  /** What came of a purchase or a sale. The menu shows it too while it is open. */
  onNote: (text: string, bad: boolean) => void = () => {};
  private column = -1;
  private focus: BuyId = 'ak47';
  private key = '';
  private wallet: Wallet | null = null;
  /** Bought this round, and the items of the last round in which something was bought. */
  private session: Bought[] = [];
  private last: BuyId[] = [];
  private asked: Asked[] = [];
  /** Answers that are reported together, once none is missing. */
  private got: Bought[] = [];
  private sold: Bought[] = [];
  private failed: Bought[] = [];
  private note = { text: '', bad: false, at: -Infinity };
  private change = { by: 0, at: -Infinity };
  private readonly fresh = new Map<BuyId, number>();
  private clock: HTMLElement | null = null;
  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    const at = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('[data-n]');
    el.addEventListener('click', (e) => { const b = at(e); if (b) this.click(b.dataset.n!, false); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); const b = at(e); if (b) this.click(b.dataset.n!, true); });
    el.addEventListener('mouseover', (e) => { const b = at(e); if (b) this.hover(b.dataset.n!); });
  }

  hover(n: string): void { const id = n.replace('sell:', ''); if (id in ABOUT) this.focus = id as BuyId; }

  show(open: boolean, column = -1): void {
    if (open && !this.open) this.note.at = -Infinity;
    this.open = open;
    this.column = column;
    this.key = '';
    if (open && this.wallet) this.focus = column >= 0 ? this.items(column)[0] : this.wallet.armory.slots[0]?.id ?? (this.wallet.team === 'T' ? 'ak47' : 'm4a1');
    this.el.classList.toggle('hidden', !open);
  }
  equipment(): void { this.show(true, EQUIPMENT); }

  /** A new round: what was bought in the previous one is what F2 buys again. */
  newRound(): void {
    const ids = this.session.filter((b) => !isAmmo(b.id)).map((b) => b.id);
    if (ids.length) this.last = ids;
    this.session = []; this.asked = []; this.got = []; this.sold = []; this.failed = [];
    this.fresh.clear();
  }

  /** What this side can buy of a column. Deathmatch sells everything to everyone. */
  private items(column: number): BuyId[] {
    const w = this.wallet!;
    return COLUMNS[column].items.filter((id) => w.free ? id !== 'kit' : !item(id).team || item(id).team === w.team);
  }

  /** How many of it the player has; for ammo, the spare rounds. */
  private count(id: BuyId): number {
    const w = this.wallet!, n = nade(id);
    if (n >= 0) return w.armory.nades[n];
    if (isAmmo(id)) return w.armory.slots[id === 'primammo' ? 0 : 1]?.reserve ?? 0;
    if (id === 'vest') return w.armor >= 100 ? 1 : 0;
    if (id === 'vesthelm') return w.armor >= 100 && w.helmet ? 1 : 0;
    return (id === 'kit' ? w.kit : w.armory.slots.some((s) => s?.id === id)) ? 1 : 0;
  }
  /** The same, and the money, as they will be when the server has answered. */
  private soon(id: BuyId): number {
    if (id === 'vest' && this.asked.some((a) => a.id === 'vesthelm' && !a.sell)) return 1;
    return this.asked.reduce((n, a) => (a.id === id ? n + (a.sell ? -a.amount : a.amount) : n), this.count(id));
  }
  private money(): number { return this.asked.reduce((n, a) => n + (a.sell ? a.price : -a.price), this.wallet!.money); }

  /** On top of a full vest only the helmet is bought. */
  private helmetOnly(id: BuyId): boolean { return id === 'vesthelm' && this.soon('vest') > 0 && !this.soon('vesthelm'); }
  private price(id: BuyId): number { return this.wallet!.free ? 0 : this.helmetOnly(id) ? HELMET_PRICE : item(id).price; }
  private name(id: BuyId): string { return this.helmetOnly(id) ? 'Helmet' : item(id).name; }

  private lastBought(id: BuyId): Bought | undefined { return this.session.filter((b) => b.id === id).pop(); }
  /** What the server gives money back for: bought this round and still as new. */
  private sellable(id: BuyId): Bought | undefined {
    const b = this.lastBought(id), w = this.wallet!;
    if (!b || w.free || isAmmo(id) || !this.count(id)) return undefined;
    if (id === 'vest' && this.lastBought('vesthelm')) return undefined;
    if (isGun(id)) { const h = w.armory.slots[WEAPONS[id].slot]; if (!h || h.clip < WEAPONS[id].magSize) return undefined; }
    return b;
  }
  /** The gun that makes way for this one, and what it brings if it can be sold. */
  private replaced(id: BuyId): { id: WeaponId; back?: Bought } | null {
    const h = isGun(id) ? this.wallet!.armory.slots[WEAPONS[id].slot] : null;
    return h && h.id !== id ? { id: h.id, back: this.sellable(h.id) } : null;
  }

  update(w: Wallet): void {
    this.wallet = w;
    const now = performance.now();
    if (this.asked.length) this.settle(now);
    if (!this.open) return;
    for (const [id, at] of this.fresh) if (now - at > FRESH) this.fresh.delete(id);
    const note = now - this.note.at < NOTE, change = now - this.change.at < FRESH;
    const key = [this.column, this.focus, w.money, w.team, w.free, w.armory.slots.map((s) => (s ? `${s.id} ${s.reserve} ${s.clip >= WEAPONS[s.id].magSize}` : '')).join(), w.armory.nades.join(), w.armor, w.helmet, w.kit,
      this.session.map((b) => b.id).join(), [...this.fresh.keys()].join(), note && this.note.at, change && this.change.at].join('|');
    if (key !== this.key) { this.key = key; this.draw(w, now, note, change); }
    const s = Math.max(0, Math.ceil(w.left)), text = Number.isFinite(w.left) ? `Shop closes in ${s} s` : w.free ? 'Everything is free' : 'Warm-up: no time limit';
    if (this.clock && this.clock.textContent !== text) { this.clock.textContent = text; this.clock.classList.toggle('late', s <= 5); }
  }

  /** Compare what was asked for with what the player has now, and report when every answer is in. */
  private settle(now: number): void {
    this.asked = this.asked.filter((a) => {
      const n = this.count(a.id), done = a.sell ? n <= a.want : n >= a.want;
      if (!done && now < a.until) return true;
      const b: Bought = { id: a.id, name: a.name, price: a.price };
      if (a.sell) this.session.splice(this.session.lastIndexOf(this.lastBought(a.id)!), 1);
      if (!done) this.failed.push(b);
      else if (a.sell) this.sold.push(b);
      else { this.got.push(b); this.session.push(b); this.fresh.set(a.id, now); }
      return false;
    });
    if (this.asked.length) return;
    const { got, sold, failed } = this, free = this.wallet!.free, by = sum(sold) - sum(got), text: string[] = [];
    this.got = []; this.sold = []; this.failed = [];
    if (got.length) text.push(free ? `You now have: ${names(got)}.` : `Bought ${names(got)} for ${usd(sum(got))}.`);
    if (sold.length) text.push(`Sold ${names(sold)} for ${usd(sum(sold))}.`);
    if (failed.length) text.push(`This did not go through: ${names(failed)}.`);
    if (by) this.change = { by, at: now };
    this.say(text.join(' '), failed.length > 0);
  }

  private say(text: string, bad: boolean): void {
    this.note = { text, bad, at: performance.now() };
    this.onNote(text, bad);
  }

  private draw(w: Wallet, now: number, note: boolean, change: boolean): void {
    const lists = COLUMNS.map((_, i) => this.items(i)), pick = this.column;
    const columns = COLUMNS.map((c, i) => `<section class="${pick === i ? 'picked' : ''}"><h3><kbd>${i + 1}</kbd>${c.title}</h3>${lists[i].map((id, k) => this.card(id, k + 1, now)).join('')}</section>`).join('');
    const ammo = ([0, 1] as const).map((s) => {
      const h = w.armory.slots[s], box = this.boxes(s);
      if (!h || !box) return '';
      const cost = Math.max(1, box.pay) * box.price, id = s ? 'secammo' : 'primammo';
      return `<button data-n="${id}" class="${box.need ? (box.pay ? '' : 'poor') : 'own'}${this.fresh.has(id) ? ' new' : ''}"><kbd>${AMMO_KEY + s}</kbd><span>${WEAPONS[h.id].name} ammo</span><small>${h.reserve} / ${WEAPONS[h.id].reserveMax}</small>${box.need ? (w.free ? '' : `<b>${usd(cost)}</b>`) : '<em>Full</em>'}</button>`;
    }).join('');
    const help = pick >= 0 ? `Press ${lists[pick].map((_, i) => `<kbd>${i + 1}</kbd>`).join(' ')} to buy, <kbd>0</kbd> to go back` : `Click to buy${w.free ? '' : ', right click to sell'}. <kbd>B</kbd> closes.`;
    this.el.innerHTML = `<header><div><h2>Buy Menu</h2><p data-clock></p></div>
        <p class="note${this.note.bad ? ' bad' : ''}">${note ? this.note.text : ''}</p>
        ${w.free ? '' : `<p class="cash">${change ? `<i class="${this.change.by < 0 ? 'less' : 'more'}" style="${since(now, this.change.at)}">${this.change.by < 0 ? '-' : '+'}${usd(Math.abs(this.change.by))}</i>` : ''}<span>Your money</span><b>${usd(w.money)}</b></p>`}</header>
      <div class="grid${pick >= 0 ? ' picking' : ''}" style="--rows:${Math.max(...lists.map((l) => l.length))}">${columns}</div>
      <aside>${this.details(this.focus)}</aside>
      ${w.free ? '' : this.receipt()}
      <footer>${ammo}<button data-n="F1"><kbd>F1</kbd><span>Auto-buy gun and armor</span></button><button data-n="F2" class="${this.last.length ? '' : 'poor'}"><kbd>F2</kbd><span>Repeat last purchase</span></button><p>${help}</p></footer>`;
    this.clock = this.el.querySelector('[data-clock]');
  }

  private card(id: BuyId, key: number, now: number): string {
    const w = this.wallet!, n = this.count(id), max = most(id), full = n >= max, sell = this.sellable(id), at = this.fresh.get(id);
    const short = full ? 0 : this.price(id) - this.money() - (this.replaced(id)?.back?.price ?? 0), poor = !w.free && short > 0;
    const mark = n ? `${sell ? 'Bought' : 'Owned'}${max > 1 ? ` ${n} of ${max}` : ''}` : poor ? `Need ${usd(short)} more` : '';
    return `<button data-n="${id}" class="${n ? 'own' : ''}${full ? ' full' : ''}${poor ? ' poor' : ''}${this.focus === id ? ' on' : ''}${at === undefined ? '' : ' new'}"${at === undefined ? '' : ` style="${since(now, at)}"`}><kbd>${key}</kbd><em>${mark}</em>${this.picture(id)}<span>${this.name(id)}</span>${w.free ? '' : `<b>${usd(full && sell ? sell.price : this.price(id))}</b>`}</button>`;
  }

  private picture(id: BuyId): string {
    return id in WEAPONS ? `<i class="pic" style="--i:url(/assets/ui/${id}.webp)"></i>` : `<svg class="pic" viewBox="0 0 24 24">${this.helmetOnly(id) ? HELMET_ICON : GEAR_ICON[id] ?? ''}</svg>`;
  }

  /** Everything paid for this round. What can still go back is a button. */
  private receipt(): string {
    const ids = [...new Set(this.session.map((b) => b.id))];
    const rows = ids.map((id) => {
      const l = this.session.filter((b) => b.id === id), text = `<span>${names(l)}</span><b>${usd(sum(l))}</b>`;
      return this.sellable(id) ? `<button data-n="sell:${id}">${text}<em>Sell</em></button>` : `<div>${text}</div>`;
    });
    return `<div class="receipt"><h3>Bought this round</h3>${rows.length ? `${rows.join('')}<p>Total <b>${usd(sum(this.session))}</b></p>` : '<p>Nothing yet</p>'}</div>`;
  }

  private details(id: BuyId): string {
    const head = `${this.picture(id)}<h3>${this.name(id)}</h3><p>${this.helmetOnly(id) ? 'Protects your head. You already have the vest.' : ABOUT[id] ?? ''}</p>`, foot = `<div class="deal">${this.deal(id)}</div>`;
    if (!isGun(id)) return head + foot;
    const d = WEAPONS[id], bar = (label: string, value: string, k: number) => `<div><span>${label}</span><b>${value}</b><i style="--k:${Math.max(0, Math.min(1, k)).toFixed(3)}"></i></div>`;
    const rpm = Math.round(60 / d.cycle), armor = Math.min(1, d.armorRatio / 2);
    return `${head}<div class="stats">${bar('Damage', String(d.damage), d.damage / 115)}${bar('Through armor', `${Math.round(armor * 100)}%`, armor)}${bar('Shots a minute', String(rpm), rpm / 800)}${bar('Magazine', String(d.magSize), d.magSize / 30)}${
      bar('Running speed', `${Math.round((d.maxSpeed / 250) * 100)}%`, (d.maxSpeed - 180) / 70)}${bar('Reload', `${d.reloadTime} s`, 1.6 / d.reloadTime)}</div>${foot}`;
  }

  /** What a click on the item would do, in words. */
  private deal(id: BuyId): string {
    const w = this.wallet!, n = this.count(id), sell = this.sellable(id), sale = sell ? `<p class="good">Right click to sell${n > 1 ? ' one' : ''} for ${usd(sell.price)}.</p>` : '';
    if (n >= most(id)) return `<p class="good">${most(id) > 1 ? 'You cannot carry more of these.' : sell ? 'You bought this.' : 'You already have this.'}</p>${sale}`;
    const old = this.replaced(id), back = old?.back?.price ?? 0, after = this.money() + back - this.price(id);
    const swap = !old ? '' : `<p>${old.back ? `Your ${WEAPONS[old.id].name} is sold for ${usd(back)}.` : w.free ? `Replaces your ${WEAPONS[old.id].name}.` : `Your ${WEAPONS[old.id].name} drops to the ground.`}</p>`;
    if (w.free) return swap;
    return after < 0 ? `<p class="bad">You need ${usd(-after)} more.</p>${sale}` : `${swap}<p>Money left after buying: <b>${usd(after)}</b></p>${sale}`;
  }

  /** Mouse button on something with a `data-n`. */
  click(n: string, sell: boolean): void {
    if (!this.wallet) return;
    if (n === 'F1') this.auto();
    else if (n === 'F2') this.again();
    else if (n === 'primammo' || n === 'secammo') { if (!sell) this.ammo(n === 'primammo' ? 0 : 1); }
    else if (n.startsWith('sell:')) this.sell(n.slice(5) as BuyId);
    else if (sell) this.sell(n as BuyId);
    else this.buy(n as BuyId);
  }

  /** Number key: a column, then an item of it. 0 goes back. */
  press(k: string): void {
    const n = Number(k);
    if (!this.wallet) return;
    if (n === 0) { if (this.column >= 0) this.column = -1; else this.show(false); return; }
    if (this.column < 0) {
      if (n === AMMO_KEY || n === AMMO_KEY + 1) this.ammo(n === AMMO_KEY ? 0 : 1);
      else if (n <= COLUMNS.length) { this.column = n - 1; this.focus = this.items(n - 1)[0]; }
      return;
    }
    const id = this.items(this.column)[n - 1];
    if (!id) return;
    this.focus = id;
    this.column = -1;
    this.buy(id);
  }

  /** Boxes of ammo that fit, and how many of them there is money for. */
  private boxes(slot: 0 | 1): { need: number; pay: number; price: number; rounds: number } | null {
    const w = this.wallet!, h = w.armory.slots[slot], box = h && AMMO[h.id];
    if (!h || !box) return null;
    const need = Math.max(0, Math.ceil((WEAPONS[h.id].reserveMax - this.soon(slot ? 'secammo' : 'primammo')) / box.rounds));
    return { need, pay: w.free ? need : Math.max(0, Math.min(need, Math.floor(this.money() / box.price))), price: w.free ? 0 : box.price, rounds: box.rounds };
  }

  /** One box of ammo (the , and . keys), or as many as fit. */
  ammo(slot: 0 | 1, max = 99, quiet = false): void {
    if (!this.wallet) return;
    const box = this.boxes(slot), n = box ? Math.min(max, box.pay) : 0, id = slot ? 'secammo' : 'primammo';
    if (!box || !n) { if (!quiet) this.say(!box ? 'You have no gun for that ammo.' : box.need ? 'Not enough money for ammo.' : 'Your ammo is already full.', true); return; }
    this.ask({ id, name: `${WEAPONS[this.wallet.armory.slots[slot]!.id].name} ammo`, price: n * box.price }, false, n * box.rounds, this.count(id) + 1);
    for (let i = 0; i < n; i++) this.onBuy(id);
  }

  auto(): void {
    const w = this.wallet;
    if (!w || this.asked.length) return;
    for (const id of AUTOBUY) {
      if (isAmmo(id)) this.ammo(id === 'primammo' ? 0 : 1, 99, true);
      else if (!(isGun(id) && (w.armory.slots[0] || this.asked.some((a) => isGun(a.id)))) && !this.refuse(id)) this.buy(id);
    }
    if (!this.asked.length) this.say('Auto-buy found nothing you need and can pay for.', true);
  }

  again(): void {
    if (!this.wallet || this.asked.length) return;
    for (const id of this.last) if (!this.refuse(id)) this.buy(id);
    if (!this.asked.length) this.say(this.last.length ? 'You have it all already, or not enough money.' : 'You have not bought anything in an earlier round.', true);
  }

  private ask(b: Bought, sell: boolean, amount: number, want: number): void { this.asked.push({ ...b, sell, amount, want, until: performance.now() + ANSWER }); }

  private sell(id: BuyId): void {
    if (this.asked.some((a) => a.id === id)) return;
    const b = this.sellable(id);
    if (!b) {
      this.say(this.wallet!.free ? 'Everything is free here, so nothing can be sold.' : !this.count(id) ? 'You do not have that.' : !this.lastBought(id) ? 'You can only sell what you bought this round.'
        : id === 'vest' ? 'Sell the helmet first.' : 'You have used it, so it cannot be sold.', true);
      return;
    }
    this.ask(b, true, 1, this.count(id) - 1);
    this.onSell(id);
  }

  /** A gun bought this round and not used makes way for the new one at full price. */
  private buy(id: BuyId): void {
    // The server has yet to answer about this item, or about another gun for the same place.
    if (this.asked.some((a) => (a.id === id && a.sell) || (isGun(id) && isGun(a.id) && WEAPONS[a.id].slot === WEAPONS[id].slot))) return;
    const no = this.refuse(id), old = this.replaced(id);
    if (no) { this.say(no, true); return; }
    const b: Bought = { id, name: this.name(id), price: this.price(id) };
    if (old?.back) this.sell(old.id);
    this.ask(b, false, 1, this.soon(id) + 1);
    this.onBuy(id);
  }

  /** The server decides; this only tells the player why it would say no. */
  private refuse(id: BuyId): string {
    const w = this.wallet!, it = item(id), short = this.price(id) - this.money() - (this.replaced(id)?.back?.price ?? 0);
    if (it.team && it.team !== w.team && !w.free) return 'Your team cannot buy that.';
    if (this.soon(id) >= most(id)) return most(id) > 1 || nade(id) >= 0 ? `You cannot carry more than ${most(id)} of those.` : `You already have the ${this.name(id)}.`;
    return !w.free && short > 0 ? `Not enough money: ${this.name(id)} costs ${usd(this.price(id))}, you need ${usd(short)} more.` : '';
  }
}
