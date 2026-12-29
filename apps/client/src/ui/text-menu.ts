/** The plain numbered menus of CS 1.6: radio commands, team choice. Number keys only; the game goes on behind them. */
export class TextMenu {
  open = '';
  private readonly el: HTMLElement;
  private pick: (n: number) => void = () => {};
  private keys: number[] = [];
  constructor(el: HTMLElement) { this.el = el; }

  /** Opening the menu that is already open closes it. `id` tells menus apart. */
  show(id: string, title: string, rows: readonly (readonly [n: number, label: string])[], pick: (n: number) => void): void {
    if (this.open === id) { this.close(); return; }
    this.open = id;
    this.pick = pick;
    this.keys = [0, ...rows.map((r) => r[0])];
    this.el.replaceChildren();
    for (const [n, t] of [[-1, title], ...rows, [0, 'Exit']] as [number, string][]) {
      const d = document.createElement('div');
      if (n >= 0) { const k = document.createElement('kbd'); k.textContent = `${n}. `; d.append(k); }
      d.append(t);
      this.el.append(d);
    }
    this.el.classList.remove('hidden');
  }
  /** A page to read, closed with 0. `html` must already be escaped. */
  page(id: string, title: string, html: string): void {
    if (this.open === id) { this.close(); return; }
    this.show(id, title, [], () => {});
    const d = document.createElement('div');
    d.className = 'page';
    d.innerHTML = html;
    this.el.insertBefore(d, this.el.lastChild);
  }
  close(): void { this.open = ''; this.el.classList.add('hidden'); }
  press(n: number): void { if (!this.keys.includes(n)) return; const f = this.pick; this.close(); if (n) f(n); }
}
