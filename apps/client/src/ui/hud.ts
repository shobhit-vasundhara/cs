import { MAPS } from '@sandline/shared/map/index.ts';
import type { Settings } from '../settings/settings.ts';
import { GRENADES, WEAPONS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import type { ArmoryState } from '@sandline/shared/weapons/weapon-sim.ts';
import type { RosterRow } from '@sandline/shared/net/protocol.ts';
import { RULES, type MatchInfo, type TeamId } from '@sandline/shared/game/rules.ts';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { BuyMenu } from './buy-menu.ts';
import { TextMenu } from './text-menu.ts';

export interface RadarDot { x: number; z: number; yaw: number; kind: 'ally' | 'enemy' | 'dead' | 'bomb' }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Width over height of each picture in /assets/ui, printed by tools/assets/render_icons.py. */
const ASPECT: Record<string, number> = { ak47: 3.4, m4a1: 3.81, mp5: 2.12, awp: 4.65, glock: 1.37, usp: 1.4, deagle: 1.75, knife: 3.86, he: 0.71, flash: 0.48, smoke: 0.41, c4: 2.5, head: 1.2 };
const icon = (id: string) => `<i class="wi" style="--i:url(/assets/ui/${id}.${id === 'head' ? 'svg' : 'webp'});--w:${ASPECT[id] ?? 1}"></i>`;
const CROSS = '<svg viewBox="0 0 24 24"><path d="M8 2h8v6h6v8h-6v6H8v-6H2V8h6z"/></svg>';
const SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 1l9 3v7c0 6-4 10-9 12-5-2-9-6-9-12V4z"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm-1 2v6l5 3 1-1.7-4-2.3V7z"/></svg>';
const mmss = (s: number) => { const t = Math.max(0, Math.ceil(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** In-game HUD. DOM only, updated on change; never takes pointer events. */
export class Hud {
  private readonly root = document.getElementById('hud')!;
  private readonly e: Record<string, HTMLElement> = {};
  private readonly cache = new Map<HTMLElement, string>();
  private readonly radar: HTMLCanvasElement;
  private map: MapDef | null = null;
  private radarBg: HTMLCanvasElement | null = null;
  private radarBox: Box = { x: 0, z: 0, w: 1, h: 1 };
  private baseGap = 4;
  private gap = -1;
  private hurtUntil = 0;
  private annUntil = 0;
  private hitAt = -1;
  private held = '';
  private slotsUntil = 0;
  private noticeUntil = 0;
  private cursor = { on: false, x: 0, y: 0 };
  readonly buy: BuyMenu;
  readonly menu: TextMenu;

  constructor() {
    this.root.innerHTML = `
      <div id="crosshair"><i class="ch-t"></i><i class="ch-b"></i><i class="ch-l"></i><i class="ch-r"></i><i class="ch-dot"></i></div>
      <div class="hitmark" data-e="hit"><i></i><i></i><i></i><i></i></div>
      <div class="blind" data-e="blind"></div><div class="hurt" data-e="hurt"></div><div class="arrows" data-e="arrows"></div>
      <div class="scope hidden" data-e="scope"><b></b><b></b></div>
      <div class="marks" data-e="marks"></div>
      <div class="pause hidden" data-e="pause"><section>
        <ul data-e="pauseCT"></ul>
        <div><h2><i></i>Match paused</h2><p class="score" data-e="pauseScore"></p><p class="why" data-e="pauseWhy"></p><b class="left" data-e="pauseLeft"></b><p class="how" data-e="pauseHow"></p></div>
        <ul data-e="pauseT"></ul>
      </section></div>
      <div class="top" data-e="top"></div>
      <canvas class="radar" width="256" height="256"></canvas><div class="place" data-e="place"></div>
      <div class="slots" data-e="slots"></div>
      <div class="feed" data-e="feed"></div><div class="chat" data-e="chat"></div>
      <div class="ann" data-e="ann"><b data-e="annT"></b><span data-e="annS"></span></div>
      <div class="spec hidden" data-e="spec"></div><div class="wait hidden" data-e="wait"></div>
      <div class="hint" data-e="hint"></div><div class="target" data-e="target"></div>
      <div class="prog hidden" data-e="prog"><span data-e="progT"></span><div><i data-e="progB"></i></div></div>
      <div class="hp" data-e="hpBox">${CROSS}<b data-e="hp">100</b></div>
      <div class="ar">${SHIELD}<b data-e="ar">0</b><small data-e="arL"></small></div>
      <div class="clock" data-e="clockBox">${CLOCK}<b data-e="clock"></b></div>
      <div class="money" data-e="money"></div>
      <div class="ammo" data-e="ammoBox"><b data-e="clip"></b><u></u><b data-e="res"></b><span data-e="wicon"></span></div>
      <div class="net" data-e="net"></div><div class="speedo" data-e="speedo"></div>
      <div class="board hidden" data-e="board"></div><div class="textmenu hidden" data-e="menu"></div>
      <div class="buy hidden" data-e="buy"></div><div class="cursor hidden" data-e="cursor"><svg viewBox="0 0 24 24"><path d="M2 1v19l5-5 3.5 8 3-1.3-3.5-7.7h7z"/></svg></div>`;
    for (const n of this.root.querySelectorAll<HTMLElement>('[data-e]')) this.e[n.dataset.e!] = n;
    this.buy = new BuyMenu(this.e.buy);
    this.menu = new TextMenu(this.e.menu);
    this.radar = this.root.querySelector('canvas')!;
    this.setVisible(false);
  }

  setVisible(v: boolean): void { this.root.classList.toggle('hidden', !v); if (!v) { this.buy.show(false); this.menu.close(); this.setCursor(false); } }

  private text(k: string, s: string): void {
    const n = this.e[k];
    if (this.cache.get(n) !== s) { this.cache.set(n, s); n.textContent = s; }
  }
  private html(k: string, s: string): void {
    const n = this.e[k];
    if (this.cache.get(n) !== s) { this.cache.set(n, s); n.innerHTML = s; }
  }
  private cls(k: string, c: string, on: boolean): void { this.e[k].classList.toggle(c, on); }

  apply(s: Readonly<Settings>): void {
    const st = document.documentElement.style;
    st.setProperty('--ch-color', s.crosshairColor);
    st.setProperty('--ch-size', `${s.crosshairSize}px`);
    st.setProperty('--ch-thick', `${s.crosshairThickness}px`);
    this.baseGap = s.crosshairGap;
    this.gap = -1;
    document.getElementById('crosshair')!.classList.toggle('dot', s.crosshairDot);
    this.cls('speedo', 'hidden', !s.showSpeed);
  }

  setMap(map: MapDef): void { this.map = map; this.radarBg = null; }

  reset(): void { this.cls('pause', 'hidden', true); this.root.classList.remove('paused'); this.e.feed.innerHTML = ''; this.e.chat.innerHTML = ''; this.annUntil = 0; this.hurtUntil = 0; this.hitAt = -1; this.noticeUntil = 0; this.e.hint.className = 'hint'; }

  setSpread(px: number): void {
    const g = Math.round((this.baseGap + px) * 2) / 2;
    if (g !== this.gap) { this.gap = g; document.documentElement.style.setProperty('--ch-gap', `${g}px`); }
  }

  setVitals(hp: number, armor: number, helmet: boolean, money: number, showMoney: boolean): void {
    this.text('hp', String(hp)); this.cls('hpBox', 'low', hp <= 25);
    this.text('ar', String(armor)); this.text('arL', helmet && armor ? 'H' : '');
    this.text('money', showMoney ? `$${money.toLocaleString('en-US')}` : '');
  }

  /** Ammo, and the weapon row that shows for a moment after switching. */
  setWeapons(now: number, a: ArmoryState): void {
    const h = a.slots[a.active]!, d = WEAPONS[h.id], gun = d.magSize > 0;
    this.text('clip', gun ? String(h.clip) : '');
    this.text('res', gun ? String(h.reserve) : '');
    this.html('wicon', icon(h.id));
    this.cls('ammoBox', 'nogun', !gun);
    this.cls('ammoBox', 'low', gun && h.clip <= d.magSize * 0.2);
    const key = a.active + h.id;
    if (key !== this.held) { this.held = key; this.slotsUntil = now + 1.5; }
    if (now > this.slotsUntil) return;
    this.html('slots', a.slots.map((s, i) => {
      if (!s) return '';
      const body = i === 3 ? GRENADES.map((g, k) => (a.nades[k] ? icon(g) + (a.nades[k] > 1 ? `<small>x${a.nades[k]}</small>` : '') : '')).join('') : icon(s.id);
      return `<div class="${i === a.active ? 'on' : ''}"><kbd>${i + 1}</kbd>${body}${i === a.active ? `<span>${WEAPONS[s.id].name}</span>` : ''}</div>`;
    }).join(''));
  }

  setMatch(m: MatchInfo, time: number, roster: RosterRow[], me: number): void {
    const planted = m.phase === 'planted', clock = m.waiting || m.paused ? '-:--' : mmss(m.endsAt - time);
    const row = roster.find((r) => r.id === me);
    this.root.dataset.team = row && !row.spec ? row.team : '';
    this.html('clock', planted ? icon('c4') : clock);
    this.cls('clockBox', 'red', planted || (m.phase === 'live' && !m.waiting && m.endsAt - time < 10));
    this.cls('clockBox', 'c4', planted);
    // Score line in plain coloured text, as servers used to print it.
    const up = (t: TeamId) => roster.filter((r) => r.team === t && !r.spec && r.alive).length;
    this.html('top', m.waiting ? '' : `<p><b class="CT">Counter-Terrorists ${m.scoreCT}</b> : <b class="T">${m.scoreT} Terrorists</b></p>${m.mode === 'bomb' ? `<p>Round ${m.round} &nbsp; Alive ${up('CT')} against ${up('T')}</p>` : ''}`);
  }

  /** Who the crosshair is on. The only place a name appears in the world view. */
  setTarget(text: string, side: 'ally' | 'enemy' | ''): void { this.text('target', text); if (this.e.target.dataset.side !== side) this.e.target.dataset.side = side; }

  /** Bar at the bottom while watching someone. `null` hides it. `health` is absent when it is not ours to know. */
  setSpectate(v: { name: string; team: TeamId | ''; health?: number; weapon: string; view: string; place: string } | null, dead: boolean): void {
    this.root.classList.toggle('dead', dead);
    this.cls('spec', 'hidden', !v);
    if (!v) return;
    this.html('spec', `<h4>${v.name ? 'Spectating' : 'Free camera'}</h4>${v.name ? `<b class="${v.team}">${esc(v.name)}</b><p>${v.health === undefined ? '' : `<span class="${v.health <= 25 ? 'low' : ''}">${v.health} HP</span>`}<span>${esc(v.weapon)}</span><span>${v.place}</span></p>` : ''}
      <div><kbd>Mouse 1</kbd> next <kbd>Mouse 2</kbd> previous <kbd>Space</kbd> view: ${v.view}</div>`);
  }

  /** Arrows over teammates, in screen pixels. They show through walls. */
  setMarks(list: readonly { x: number; y: number; far: number }[]): void {
    const box = this.e.marks;
    while (box.children.length < list.length) box.appendChild(document.createElement('i'));
    for (let i = 0; i < box.children.length; i++) {
      const n = box.children[i] as HTMLElement, m = list[i];
      n.style.display = m ? '' : 'none';
      if (m) n.style.transform = `translate(${m.x.toFixed(1)}px,${m.y.toFixed(1)}px) scale(${Math.max(0.6, 1.1 - m.far / 4000).toFixed(2)})`;
    }
  }

  /** Notice while one team is empty. `code` is how others get in. */
  setWaiting(on: boolean, code: string): void {
    this.cls('wait', 'hidden', !on);
    if (on) this.html('wait', `<b>Waiting for players</b><span>The match starts when both teams have a player.</span>${code ? `<span>Match code <kbd>${esc(code)}</kbd> · Esc, Invite Players</span>` : ''}`);
  }
  /** Hosted match: who is here and ready in the warm-up, and why the match is paused. */
  setCup(m: MatchInfo, time: number, roster: RosterRow[], me: number, code: string): void {
    this.setPause(m, time, roster, me);
    const soon = !m.paused && !!m.pauseBy && m.phase !== 'over';
    this.cls('wait', 'hidden', !m.waiting && !soon);
    this.cls('wait', 'soon', soon);
    if (soon) { this.html('wait', `<b>Pause after this round</b><span>${esc(m.pauseBy)} asked for it.</span>`); return; }
    if (!m.waiting) return;
    const on = roster.filter((r) => !r.spec), n = (t: TeamId) => on.filter((r) => r.team === t).length, self = roster.find((r) => r.id === me), host = roster.find((r) => r.host), both = n('T') > 0 && n('CT') > 0;
    this.html('wait', `<b>Warm-up</b><span>Terrorists ${n('T')} / ${RULES.teamSize} · Counter-Terrorists ${n('CT')} / ${RULES.teamSize} · Ready ${on.filter((r) => r.ready).length} / ${on.filter((r) => !r.host).length}</span>
      <span>${self?.host ? (both ? 'Press <kbd>P</kbd> to start the match. It need not be full.' : 'You can start when each side has a player.') : self && !self.spec ? (self.ready ? 'You are ready. Press <kbd>P</kbd> to undo.' : 'Press <kbd>P</kbd> when you are ready.') : ''}${self?.host || !host ? '' : ` ${esc(host.name)} starts the match.`}</span><span>Match code <kbd>${esc(code)}</kbd> · Esc, Invite Players</span>`);
  }
  /** The big sign across the screen while a hosted match stands still: why, for how long, who is there, and who can go on. */
  private setPause(m: MatchInfo, time: number, roster: RosterRow[], me: number): void {
    this.cls('pause', 'hidden', !m.paused);
    this.root.classList.toggle('paused', m.paused);
    if (!m.paused) return;
    const on = roster.filter((r) => !r.spec), away = on.filter((r) => r.away), host = roster.find((r) => r.host);
    const names = away.map((r) => `<b class="${r.team}">${esc(r.name)}</b>`), list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    this.html('pauseScore', `<span class="CT">Counter-Terrorists <b>${m.scoreCT}</b></span><span class="T"><b>${m.scoreT}</b> Terrorists</span>`);
    this.html('pauseWhy', `${m.pauseBy ? `Paused by <b>${esc(m.pauseBy)}</b>` : ''}${m.pauseBy && list ? '<br>' : ''}${list ? `${list} lost the connection` : ''}`);
    this.text('pauseLeft', m.pauseEnds ? mmss(m.pauseEnds - time) : '');
    this.html('pauseHow', m.pauseBy ? (host?.id === me ? 'Press <kbd>P</kbd> to go on' : `${host ? esc(host.name) : 'The host'} decides when to go on`) : 'Play goes on when they are back, or when the time is up');
    for (const t of ['CT', 'T'] as const) this.html(`pause${t}`, on.filter((r) => r.team === t).map((r) => `<li class="${r.away ? 'away' : ''}"><i></i><span>${esc(r.name)}</span>${r.away ? '<small>away</small>' : ''}</li>`).join(''));
  }
  setPlace(s: string): void { this.text('place', s); }
  setHint(s: string): void { if (!this.noticeUntil) this.text('hint', s); }
  /** Short message in place of the hint, as when something was bought or refused. */
  notice(now: number, s: string, mood: '' | 'good' | 'bad' = ''): void { this.text('hint', s); this.e.hint.className = `hint said ${mood}`; this.noticeUntil = now + 2.2 + s.length * 0.02; }
  setNet(s: string): void { this.text('net', s); }
  setSpeed(v: number): void { this.text('speedo', String(Math.round(v))); }
  setBlind(a: number): void { this.e.blind.style.opacity = a > 0.003 ? a.toFixed(3) : '0'; }
  setScope(on: boolean): void { this.cls('scope', 'hidden', !on); }
  setCrosshair(on: boolean): void { document.getElementById('crosshair')!.classList.toggle('hidden', !on); }

  setProgress(label: string, k: number): void {
    this.cls('prog', 'hidden', !label);
    if (label) { this.text('progT', label); this.e.progB.style.width = `${(Math.min(1, k) * 100).toFixed(1)}%`; }
  }

  announce(now: number, title: string, sub = '', cls = '', secs = 3): void {
    this.e.annT.textContent = title; this.e.annS.textContent = sub;
    this.cache.delete(this.e.annT); this.cache.delete(this.e.annS);
    this.e.ann.className = `ann on ${cls}`;
    this.annUntil = now + secs;
  }

  private hits = 0;
  hitmark(now: number, kill: boolean, head: boolean): void {
    this.hitAt = now;
    this.hits++;
    // Two names for the same movement: a changed name makes the browser start it again on every hit of a burst.
    this.e.hit.className = `hitmark on ${this.hits % 2 ? 'odd' : 'even'}${kill ? ' kill' : ''}${head ? ' head' : ''}`;
  }

  /** `angle`: degrees clockwise from straight ahead. */
  hurt(now: number, angle: number, amount: number): void {
    this.hurtUntil = now + 0.25 + Math.min(0.5, amount / 90);
    const a = document.createElement('i');
    a.style.transform = `rotate(${angle}deg)`;
    this.e.arrows.appendChild(a);
    setTimeout(() => a.remove(), 1100);
  }

  feed(k: string, v: string, assist: string, weapon: WeaponId | 'fall', kt: string, vt: string, flags: { head: boolean; wall: boolean; blind: boolean; me: boolean }): void {
    const r = document.createElement('div');
    r.className = flags.me ? 'me' : '';
    const w = weapon === 'fall' ? '<small>fell</small>' : icon(weapon);
    r.innerHTML = `${k === v ? '' : `<b class="${kt}">${esc(k)}</b>${assist ? ` + <b class="${kt}">${esc(assist)}</b>` : ''}`}<span>${flags.blind ? '<small>blind</small>' : ''}${w}${flags.wall ? '<small>wall</small>' : ''}${flags.head ? icon('head') : ''}</span><b class="${vt}">${esc(v)}</b>`;
    this.e.feed.appendChild(r);
    while (this.e.feed.children.length > 6) this.e.feed.firstChild!.remove();
    setTimeout(() => r.remove(), 6500);
  }

  /** `tag`: what the speaker is, such as *DEAD*. Lines without a speaker come from the game itself. */
  chat(from: string, team: string, text: string, teamOnly: boolean, tag = ''): void {
    const r = document.createElement('div');
    if (!from) r.className = 'sys';
    r.innerHTML = `${tag}${teamOnly && from ? `(${team === 'T' ? 'Terrorist' : team === 'CT' ? 'Counter-Terrorist' : 'Spectator'}) ` : ''}${from ? `<b class="${team}">${esc(from)}</b> : ` : ''}${esc(text)}`;
    this.e.chat.appendChild(r);
    while (this.e.chat.children.length > 8) this.e.chat.firstChild!.remove();
    setTimeout(() => r.classList.add('old'), 9000);
  }

  /** Radio call from a teammate. */
  radio(from: string, team: string, text: string): void {
    this.chat(`${from} (RADIO)`, team, text, false);
  }

  update(now: number): void {
    if (this.noticeUntil && now > this.noticeUntil) { this.noticeUntil = 0; this.e.hint.className = 'hint'; this.text('hint', ''); }
    this.cls('slots', 'on', now < this.slotsUntil);
    this.e.hurt.style.opacity = now < this.hurtUntil ? String(Math.min(1, (this.hurtUntil - now) * 2.2)) : '0';
    if (this.annUntil && now > this.annUntil) { this.annUntil = 0; this.cls('ann', 'on', false); }
    if (this.hitAt >= 0 && now > this.hitAt + (this.e.hit.classList.contains('kill') ? 0.42 : 0.2)) { this.hitAt = -1; this.cls('hit', 'on', false); }
  }

  /** Scoreboard, and the result once the match is over: the team in the lead first, players by kills, then by fewest deaths. */
  showBoard(show: boolean, rows: RosterRow[], me: number, title: string, m: MatchInfo): void {
    this.cls('board', 'hidden', !show);
    if (!show) return;
    const mine = rows.find((r) => r.id === me), over = m.phase === 'over', bomb = m.mode === 'bomb', rank = (a: RosterRow, b: RosterRow) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists;
    const best = over ? rows.filter((r) => !r.spec && r.kills > 0).sort(rank)[0] : undefined;
    const money = bomb && !over && rows.some((r) => !r.spec && r.money >= 0), count = (n: number) => `${n} player${n === 1 ? '' : 's'}`;
    // Who carries the bomb is for the Terrorists and for spectators.
    const carrier = bomb && (!mine || mine.spec || mine.team === 'T') ? m.bomb.carrier : -1;
    const tag = (r: RosterRow) => (r === best ? 'Best player' : r.away ? 'Left' : m.waiting && r.ready ? 'Ready' : over ? '' : !r.alive ? 'Dead' : r.id === carrier ? 'Bomb' : '');
    const team = (t: TeamId, name: string, score: number) => {
      const l = rows.filter((r) => r.team === t && !r.spec).sort(rank);
      return `<tbody class="${t}"><tr class="head"><td>${name} - ${count(l.length)}</td><td></td><td></td><td>${score}</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>${l.map((r) => `<tr class="${r.id === me ? 'me' : ''}${r.alive || over ? '' : ' dead'}"><td>${esc(r.name)}${r.host ? ' <small>host</small>' : ''}</td><td>${tag(r)}</td><td>${money && r.money >= 0 ? `$${r.money}` : ''}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.assists}</td><td>${(r.kills / Math.max(1, r.deaths)).toFixed(1)}</td><td>${r.kills ? `${Math.round((r.hs / r.kills) * 100)}%` : '-'}</td><td>${r.acc ? `${r.acc}%` : '-'}</td><td>${r.bot ? 'BOT' : r.ping}</td></tr>`).join('')}</tbody>`;
    };
    const sides = [team('T', 'Terrorists', m.scoreT), team('CT', 'Counter-Terrorists', m.scoreCT)];
    if (m.scoreCT > m.scoreT || (m.scoreCT === m.scoreT && mine?.team === 'CT')) sides.reverse();
    const lead = m.scoreT === m.scoreCT ? '' : m.scoreT > m.scoreCT ? 'T' : 'CT', spec = rows.filter((r) => r.spec);
    const result = !lead ? 'Draw' : !mine || mine.spec ? `${lead === 'T' ? 'Terrorists' : 'Counter-Terrorists'} win` : lead === mine.team ? 'Victory' : 'Defeat';
    const map = esc(MAPS.find((k) => k.id === this.map?.name)?.title ?? '');
    this.html('board', `${over ? `<h2 class="${lead}">${result}, ${m.scoreT} to ${m.scoreCT}</h2>` : ''}<table><thead><tr><th>${esc(title)} - ${map}${bomb ? '' : ', deathmatch'}</th><th></th><th>${money ? 'Money' : ''}</th><th>Score</th><th>Deaths</th><th>Assists</th><th>K/D</th><th>HS</th><th>Hits</th><th>Latency</th></tr></thead>${sides.join('')}${spec.length ? `<tbody class="S"><tr class="head"><td colspan="10">Spectators - ${count(spec.length)}</td></tr><tr><td colspan="10">${spec.map((r) => esc(r.name)).join(', ')}</td></tr></tbody>` : ''}</table>`);
  }

  /** Mouse for the buy menu while the pointer is locked: moves the drawn cursor and clicks what is under it. */
  readonly pointer = (dx: number, dy: number, button: number): void => {
    const c = this.cursor, w = window.innerWidth, h = window.innerHeight;
    c.x = Math.max(0, Math.min(w - 1, c.x + dx));
    c.y = Math.max(0, Math.min(h - 1, c.y + dy));
    this.e.cursor.style.transform = `translate(${c.x}px,${c.y}px)`;
    const n = (document.elementFromPoint(c.x, c.y) as HTMLElement | null)?.closest<HTMLElement>('.buy [data-n]')?.dataset.n;
    if (!n) return;
    if (button) this.buy.click(n, button === 2); else this.buy.hover(n);
  };
  /** Show the cursor with the menu. `locked`: the browser's own cursor is hidden. */
  setCursor(on: boolean): void {
    if (on === this.cursor.on) return;
    this.cursor = { on, x: window.innerWidth / 2, y: window.innerHeight / 2 };
    this.e.cursor.style.transform = `translate(${this.cursor.x}px,${this.cursor.y}px)`;
    this.cls('cursor', 'hidden', !on);
  }

  drawRadar(px: number, pz: number, yaw: number, dots: RadarDot[]): void {
    const c = this.radar, g = c.getContext('2d')!, R = c.width / 2, scale = 0.075;
    if (!this.radarBg && this.map) { this.radarBox = mapBox(this.map); this.radarBg = paintRadarBg(this.map, this.radarBox); }
    const B = this.radarBox;
    g.clearRect(0, 0, c.width, c.height);
    g.save();
    g.beginPath(); g.arc(R, R, R - 2, 0, 7); g.clip();
    g.fillStyle = 'rgba(0,38,0,.55)'; g.fillRect(0, 0, c.width, c.height);
    g.translate(R, R); g.rotate((yaw * Math.PI) / 180); g.scale(scale, scale); g.translate(-px, -pz);
    if (this.radarBg) g.drawImage(this.radarBg, B.x, B.z, B.w, B.h);
    // Site letters stay upright while the map turns.
    g.font = '700 260px Verdana, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,214,150,.9)';
    for (const [n, z] of Object.entries(this.map?.bombsites ?? {})) {
      g.save(); g.translate((z.min.x + z.max.x) / 2, (z.min.z + z.max.z) / 2); g.rotate((-yaw * Math.PI) / 180); g.fillText(n, 0, 0); g.restore();
    }
    for (const d of dots) {
      g.save();
      // Keep far markers on the rim.
      let dx = d.x - px, dz = d.z - pz; const l = Math.hypot(dx, dz), m = (R - 10) / scale;
      if (l > m) { dx *= m / l; dz *= m / l; }
      g.translate(px + dx, pz + dz);
      if (d.kind === 'dead') { g.strokeStyle = 'rgba(220,220,220,.5)'; g.lineWidth = 26; g.beginPath(); g.moveTo(-55, -55); g.lineTo(55, 55); g.moveTo(55, -55); g.lineTo(-55, 55); g.stroke(); }
      else if (d.kind === 'bomb') { g.rotate((-yaw * Math.PI) / 180); g.fillStyle = '#ffb02e'; g.fillRect(-62, -44, 124, 88); }
      else {
        g.rotate((-d.yaw * Math.PI) / 180);
        g.fillStyle = d.kind === 'enemy' ? '#ff3a2c' : '#7dff7d';
        g.beginPath(); g.arc(0, 0, 74, 0, 7); g.fill();
        g.beginPath(); g.moveTo(-52, -62); g.lineTo(0, -150); g.lineTo(52, -62); g.fill();
      }
      g.restore();
    }
    g.restore();
    g.strokeStyle = 'rgba(110,230,110,.55)'; g.lineWidth = 2; g.beginPath(); g.arc(R, R, R - 2, 0, 7); g.moveTo(R, 4); g.lineTo(R, c.height - 4); g.moveTo(4, R); g.lineTo(c.width - 4, R); g.globalAlpha = 0.45; g.stroke(); g.globalAlpha = 1;
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(R, R - 9); g.lineTo(R + 7, R + 7); g.lineTo(R, R + 3); g.lineTo(R - 7, R + 7); g.fill();
  }
}

interface Box { x: number; z: number; w: number; h: number }
function mapBox(map: MapDef): Box {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const b of map.brushes) { x0 = Math.min(x0, b.min.x); z0 = Math.min(z0, b.min.z); x1 = Math.max(x1, b.max.x); z1 = Math.max(z1, b.max.z); }
  return { x: x0, z: z0, w: x1 - x0, h: z1 - z0 };
}

/** Top-down picture of the map at 1 px = 4 units, in the green of the old radar. */
function paintRadarBg(map: MapDef, box: Box): HTMLCanvasElement {
  const c = document.createElement('canvas'), k = 0.25;
  c.width = Math.ceil(box.w * k); c.height = Math.ceil(box.h * k);
  const g = c.getContext('2d')!, X = (x: number) => (x - box.x) * k, Z = (z: number) => (z - box.z) * k;
  const rect = (b: { min: { x: number; z: number }; max: { x: number; z: number } }, f: string) => { g.fillStyle = f; g.fillRect(X(b.min.x), Z(b.min.z), (b.max.x - b.min.x) * k + 0.5, (b.max.z - b.min.z) * k + 0.5); };
  for (const b of map.brushes) if (!b.invisible && b.max.y <= 40 && b.min.y < -90) rect(b, b.max.y > -40 ? 'rgba(120,200,120,.42)' : 'rgba(80,150,80,.42)');
  for (const b of [...map.brushes].sort((p, q) => p.max.y - q.max.y)) if (b.max.y > 120 ? b.min.y < -90 : b.max.y > -60 && b.min.y > -100 && b.min.y < 60 && b.max.y - b.min.y > 8 && b.material !== 'sand' && b.material !== 'paving') rect(b, b.max.y > 120 ? '#0a1f0a' : '#4c7d4c');
  if (map.bombsites) {
    for (const z of Object.values(map.bombsites)) { rect(z, 'rgba(255,120,60,.3)'); }
  }
  return c;
}
