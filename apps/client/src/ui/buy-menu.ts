import { AMMO, BUY_ITEMS, GRENADES, HELMET_PRICE, WEAPONS, type BuyId, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import type { ArmoryState } from '@sandline/shared/weapons/weapon-sim.ts';
import type { TeamId } from '@sandline/shared/game/rules.ts';

/** What the player has, as far as buying goes. `free`: deathmatch, nothing costs money. */
export interface Wallet { money: number; team: TeamId; free: boolean; armory: ArmoryState; armor: number; helmet: boolean; kit: boolean }

/** Columns in the order of their number keys. */
const COLUMNS: readonly { title: string; cls: string; items: readonly BuyId[] }[] = [
  { title: 'Sidearms', cls: 'c1', items: ['glock', 'usp', 'deagle'] },
  { title: 'SMGs', cls: 'c2', items: ['mp5'] },
  { title: 'Rifles', cls: 'c3', items: ['ak47', 'm4a1'] },
  { title: 'Sniper rifles', cls: 'c4', items: ['awp'] },
  { title: 'Grenades', cls: 'c5', items: ['flash', 'he', 'smoke'] },
  { title: 'Armor', cls: 'c6', items: ['vest', 'vesthelm', 'kit'] },
];
const ARMOR = 5;
const ABOUT: Partial<Record<BuyId, string>> = {
  vest: 'Protects the body from bullets and blasts.', vesthelm: 'Protects the body and the head.', kit: 'Halves the time it takes to defuse the bomb.',
  flash: 'Blinds and deafens. You can carry two.', he: 'Explodes and hurts everyone close by.', smoke: 'Blocks the view for a while.',
};
const GEAR_ICON: Partial<Record<BuyId, string>> = {
  vest: '<path d="M7 2l3 2h4l3-2 3 3-1 6 1 11H4l1-11-1-6z"/>',
  vesthelm: '<path d="M4 10a8 8 0 0 1 16 0v3H4zM6 15h12l-1 7H7z"/>',
  kit: '<path d="M5 2l6 8-2 2-6-7zM19 2l-6 8 2 2 6-7zM9 12l3-1 3 1 3 9-3 1-3-7-3 7-3-1z"/>',
};
/** Rifle first, then the ammo and armor that are left to buy. */
const AUTOBUY: readonly BuyId[] = ['m4a1', 'ak47', 'mp5', 'primammo', 'secammo', 'vesthelm', 'vest', 'kit'];

const isGun = (id: BuyId): id is WeaponId => id in WEAPONS && WEAPONS[id as WeaponId].slot < 2;
const item = (id: BuyId) => BUY_ITEMS.find((i) => i.id === id)!;
const nade = (id: BuyId) => (GRENADES as readonly string[]).indexOf(id);

/**
 * Buy screen: every item at once as a card, sorted in columns. Click buys, right click sells what
 * was bought this round. By keyboard: the number of a column, then the number of an item. It stays open.
 */
export class BuyMenu {
  open = false;
  onBuy: (id: BuyId) => void = () => {};
  onSell: (id: BuyId) => void = () => {};
  /** Why a purchase was refused. */
  onDeny: (why: string) => void = () => {};
  private column = -1;
  private focus: BuyId = 'ak47';
  private key = '';
  private wallet: Wallet | null = null;
  /** Bought this round and last round. */
  private session: BuyId[] = [];
  private last: BuyId[] = [];
  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    const at = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('[data-n]');
    el.addEventListener('click', (e) => { const b = at(e); if (b) this.click(b.dataset.n!, false); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); const b = at(e); if (b) this.click(b.dataset.n!, true); });
    el.addEventListener('mouseover', (e) => { const b = at(e); if (b) this.hover(b.dataset.n!); });
  }

  hover(n: string): void { if (n in WEAPONS || n in ABOUT) this.focus = n as BuyId; }

  show(open: boolean, column = -1): void {
    this.open = open;
    this.column = column;
    this.key = '';
    if (open && this.wallet) this.focus = column >= 0 ? this.items(column)[0] : this.wallet.armory.slots[0]?.id ?? (this.wallet.team === 'T' ? 'ak47' : 'm4a1');
    this.el.classList.toggle('hidden', !open);
  }
  equipment(): void { this.show(true, ARMOR); }

  /** A new round: what was bought in the previous one is what F2 buys again. */
  newRound(): void { if (this.session.length) this.last = this.session; this.session = []; }

  /** What this side can buy of a column. Deathmatch sells everything to everyone. */
  private items(column: number): BuyId[] {
    const w = this.wallet!;
    return COLUMNS[column].items.filter((id) => w.free ? id !== 'kit' : !item(id).team || item(id).team === w.team);
  }

  private price(id: BuyId): number { return id === 'vesthelm' && this.wallet!.armor >= 100 ? HELMET_PRICE : item(id).price; }

  private owned(id: BuyId): boolean {
    const w = this.wallet!, n = nade(id);
    if (n >= 0) return w.armory.nades[n] > 0;
    if (id === 'vest') return w.armor >= 100;
    if (id === 'vesthelm') return w.armor >= 100 && w.helmet;
    return id === 'kit' ? w.kit : w.armory.slots.some((s) => s?.id === id);
  }

  update(w: Wallet): void {
    this.wallet = w;
    if (!this.open) return;
    const key = [this.column, this.focus, w.money, w.team, w.free, w.armory.slots.map((s) => (s ? s.id + s.reserve : '')).join(), w.armory.nades.join(), w.armor, w.helmet, w.kit, this.session.join()].join('|');
    if (key === this.key) return;
    this.key = key;
    const card = (id: BuyId, i: number) => {
      const own = this.owned(id), poor = !w.free && !own && w.money < this.price(id), n = nade(id), count = n >= 0 ? w.armory.nades[n] : 0;
      const tag = own ? `<em>${count > 1 ? `Owned x${count}` : 'Owned'}</em>` : w.free ? '' : `<b>$${this.price(id)}</b>`;
      return `<button data-n="${id}" class="${own ? 'own' : ''}${poor ? ' poor' : ''}${this.focus === id ? ' on' : ''}"><kbd>${i + 1}</kbd>${this.picture(id)}<span>${item(id).name}</span>${tag}</button>`;
    };
    const columns = COLUMNS.map((c, i) => `<section class="${c.cls}${this.column === i ? ' picked' : ''}"><h3><kbd>${i + 1}</kbd>${c.title}</h3>${this.items(i).map(card).join('')}</section>`).join('');
    const ammo = ([0, 1] as const).map((s) => { const h = w.armory.slots[s]; return h ? `<button data-n="${s ? 'secammo' : 'primammo'}" class="small${this.ammoPrice(s) ? '' : ' own'}"><kbd>${s ? 8 : 7}</kbd><span>${WEAPONS[h.id].name} ammo</span>${this.ammoPrice(s) ? `<b>${w.free ? '' : `$${this.ammoPrice(s)}`}</b>` : '<em>Full</em>'}</button>` : ''; }).join('');
    this.el.innerHTML = `<header><h2>Buy Menu</h2><p>${w.free ? 'Everything is free' : `You have<b>$${w.money}</b>`}</p></header>
      <div class="grid">${columns}</div>
      <aside>${this.details(this.focus)}</aside>
      <footer>${ammo}<button data-n="F1" class="small"><kbd>F1</kbd><span>Auto-buy</span></button><button data-n="F2" class="small"><kbd>F2</kbd><span>Buy again</span></button><p>Click to buy${w.free ? '' : ', right click to sell'}. <kbd>B</kbd> or <kbd>0</kbd> closes.</p></footer>`;
  }

  private picture(id: BuyId): string {
    return id in WEAPONS ? `<i class="${isGun(id) ? 'gun' : 'nade'}" style="--i:url(/assets/ui/${id}.webp)"></i>` : `<svg viewBox="0 0 24 24">${GEAR_ICON[id] ?? ''}</svg>`;
  }

  private ammoPrice(slot: 0 | 1): number {
    const h = this.wallet!.armory.slots[slot], box = h && AMMO[h.id];
    return box ? box.price * Math.max(0, Math.ceil((WEAPONS[h.id].reserveMax - h.reserve) / box.rounds)) : 0;
  }

  private details(id: BuyId): string {
    const head = `${this.picture(id)}<h3>${item(id).name}</h3>`;
    if (!isGun(id)) return `${head}<p>${ABOUT[id] ?? ''}</p>`;
    const d = WEAPONS[id], bar = (label: string, value: string, k: number) => `<div class="stat"><span>${label}</span><b>${value}</b><i style="--k:${Math.min(1, k).toFixed(3)}"></i></div>`;
    const rpm = Math.round(60 / d.cycle);
    return head + bar('Damage', String(d.damage), d.damage / 115) + bar('Fire rate', `${rpm} / min`, rpm / 800) + bar('Against armor', `${Math.round(Math.min(1, d.armorRatio / 2) * 100)}%`, d.armorRatio / 2)
      + bar('Magazine', String(d.magSize), d.magSize / 30) + bar('Speed', String(d.maxSpeed), (d.maxSpeed - 180) / 70) + bar('Reload', `${d.reloadTime} s`, 1.6 / d.reloadTime);
  }

  /** Mouse button on something with a `data-n`. */
  click(n: string, sell: boolean): void {
    if (!this.wallet) return;
    if (n === 'F1') this.auto();
    else if (n === 'F2') this.again();
    else if (n === 'primammo' || n === 'secammo') this.ammo(n === 'primammo' ? 0 : 1);
    else if (sell) this.sell(n as BuyId);
    else this.buy(n as BuyId, this.wallet.money);
  }

  /** Number key: a column, then an item of it. 0 goes back. */
  press(k: string): void {
    const n = Number(k);
    if (!this.wallet) return;
    if (n === 0) { if (this.column >= 0) { this.column = -1; this.key = ''; } else this.show(false); return; }
    if (this.column < 0) {
      if (n === 7 || n === 8) this.ammo(n === 7 ? 0 : 1);
      else if (n <= COLUMNS.length) { this.column = n - 1; this.focus = this.items(n - 1)[0]; }
      return;
    }
    const id = this.items(this.column)[n - 1];
    if (!id) return;
    this.focus = id;
    this.column = -1;
    this.buy(id, this.wallet.money);
  }

  /** One box of ammo (the , and . keys), or as many as fit. */
  ammo(slot: 0 | 1, boxes = 99): void {
    const w = this.wallet, h = w?.armory.slots[slot], box = h && AMMO[h.id];
    if (!w || !h || !box) return;
    const need = Math.ceil((WEAPONS[h.id].reserveMax - h.reserve) / box.rounds), n = Math.min(boxes, need, w.free ? 99 : Math.floor(w.money / box.price));
    if (!need) return;
    if (!n) { this.onDeny('Not enough money.'); return; }
    for (let i = 0; i < n; i++) this.onBuy(slot ? 'secammo' : 'primammo');
  }

  auto(): void {
    const w = this.wallet;
    if (!w) return;
    let money = w.money, primary = !!w.armory.slots[0], armored = false;
    for (const id of AUTOBUY) {
      if (id === 'primammo' || id === 'secammo') { if (w.armory.slots[id === 'primammo' ? 0 : 1]) this.ammo(id === 'primammo' ? 0 : 1); continue; }
      if ((isGun(id) && primary) || (id === 'vest' && armored) || this.refuse(id, money)) continue;
      money -= this.buy(id, money);
      if (isGun(id)) primary = true;
      if (id === 'vesthelm') armored = true;
    }
  }

  again(): void {
    let money = this.wallet?.money ?? 0;
    for (const id of [...this.last]) if (!this.refuse(id, money)) money -= this.buy(id, money);
  }

  private sell(id: BuyId): void {
    const at = this.session.lastIndexOf(id);
    if (at < 0 || !this.owned(id)) { this.onDeny(this.owned(id) ? 'You can only sell what you bought this round.' : 'You do not have that.'); return; }
    this.session.splice(at, 1);
    this.onSell(id);
  }

  /** Buys, and returns what it cost. A gun bought this round makes way for the new one at full price. */
  private buy(id: BuyId, money: number): number {
    const w = this.wallet!, old = isGun(id) && !w.free ? w.armory.slots[WEAPONS[id].slot]?.id : undefined;
    const swap = old && old !== id && this.session.includes(old as BuyId) ? (old as BuyId) : null, back = swap ? this.price(swap) : 0;
    const no = this.refuse(id, money + back);
    if (no) { this.onDeny(no); return 0; }
    if (swap) this.sell(swap);
    this.onBuy(id);
    this.session.push(id);
    return w.free ? 0 : this.price(id) - back;
  }

  /** The server decides; this only tells the player why it would say no. */
  private refuse(id: BuyId, money: number): string {
    const w = this.wallet!, it = item(id), n = nade(id);
    if (it.team && it.team !== w.team && !w.free) return 'Your team cannot buy that.';
    if (n >= 0) { const m = WEAPONS[id as WeaponId].model; if (m.kind === 'grenade' && w.armory.nades[n] >= m.maxCarry) return 'You cannot carry more of those.'; }
    else if (this.owned(id)) return 'You already have that.';
    return !w.free && money < this.price(id) ? 'Not enough money.' : '';
  }
}
