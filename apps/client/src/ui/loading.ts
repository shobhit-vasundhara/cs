import { MAPS, type MapId } from '@sandline/shared/map/index.ts';
import { poster } from './poster.ts';

const ROUNDS = 30;
const TIPS = [
  'Stop before you shoot. Bullets spread while you move.',
  'Hold Shift to walk. Walking feet make no sound.',
  'Fire in short bursts and let the barrel settle.',
  'Wood and thin walls do not stop every bullet.',
  'A defuse kit saves seconds you may not have.',
  'Check the radar for the site letters before you run.',
  'Playing with friends? The host starts the match with P, full or not.',
];

/** Poster with a magazine that fills up as things load. Only the compositor moves it, so it stays smooth while the page works. */
export class LoadingScreen {
  private el: HTMLElement | null = null;
  private tip = Math.floor(Math.random() * TIPS.length);
  private timer = 0;

  /** `intro`: the first one after opening the page carries the name of the game. */
  show(map: MapId, intro = false): void {
    this.el?.remove();
    clearInterval(this.timer);
    const m = MAPS.find((k) => k.id === map)!, el = document.createElement('div');
    el.className = 'loading';
    el.innerHTML = `${poster(map, intro ? 'SANDLINE' : m.title.toUpperCase())}<div class="dust"></div><div class="dust b"></div>
      <footer><div class="where"><b>${m.title}</b><span>${m.about}</span></div>
        <div class="load" role="progressbar" aria-valuemin="0" aria-valuemax="100"><p><span data-what>Starting</span><b data-part>0%</b></p><div class="mag">${'<i></i>'.repeat(ROUNDS)}</div></div>
        <p class="tip" data-tip></p></footer>`;
    document.body.appendChild(el);
    this.el = el;
    const next = () => { el.querySelector('[data-tip]')!.textContent = TIPS[this.tip++ % TIPS.length]; };
    next();
    this.timer = window.setInterval(next, 6000);
  }

  set(what: string, k: number): void {
    const el = this.el;
    if (!el) return;
    const part = Math.round(Math.max(0, Math.min(1, k)) * 100);
    el.querySelector('[data-what]')!.textContent = what;
    el.querySelector('[data-part]')!.textContent = `${part}%`;
    el.querySelector('.load')!.setAttribute('aria-valuenow', String(part));
    el.querySelectorAll('.mag i').forEach((n, i) => n.classList.toggle('in', (i + 1) / ROUNDS <= k + 1e-6));
  }

  hide(): void {
    const el = this.el;
    this.el = null;
    clearInterval(this.timer);
    if (!el) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 450);
  }
}
