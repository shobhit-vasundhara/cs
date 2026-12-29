import type { Settings, SettingsStore } from '../settings/settings.ts';
import type { Lobby } from '../net/lobby.ts';
import { canAsk, parseTarget, queryServer, saveServer, savedServers, type ServerStatus } from '../net/servers.ts';
import { COMMANDS, findMap, findNamed, parseCommand } from '@sandline/shared/net/commands.ts';
import type { RoomOptions } from '@sandline/shared/net/protocol.ts';
import type { GameMode, TeamId } from '@sandline/shared/game/rules.ts';
import { mapId, MAPS, type MapId } from '@sandline/shared/map/index.ts';

type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
type Team = TeamId | 'auto' | 'spec';

export type PlayRequest =
  | { kind: 'quick'; mode: GameMode; map: MapId; team: Team }
  | { kind: 'create'; options: RoomOptions; team: Team }
  | { kind: 'join'; code: string; team: Team }
  | { kind: 'offline'; options: RoomOptions; team: Team };

export interface MenuHooks {
  play(r: PlayRequest): Promise<void>;
  resume(): void;
  leave(): void;
  switchTeam(team: Team): void;
  /** Name of the map on screen. */
  map(): string;
  /** Invite link of the current online match, or null. */
  link(): string | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const opt = (v: string, label: string, cur: string) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
/** Real picture of a map. */
const shot = (map: string) => `/assets/maps/${map}.jpg`;
const range = (id: NumKey, label: string, min: number, max: number, step: number, v: number) => `<label class="row">${label}<input data-num="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${v}"><output>${v}</output></label>`;
const check = (id: BoolKey, label: string, v: boolean) => `<label class="check"><input data-bool="${id}" type="checkbox" ${v ? 'checked' : ''}>${label}</label>`;
/** A window with a title bar to drag it by. `foot` is the row of buttons at the bottom. */
const win = (id: string, title: string, body: string, foot = '', cls = '') => `<section class="win ${cls} hidden" data-win="${id}" role="dialog" aria-label="${title}"><h2><span data-title>${title}</span><button data-do="close" aria-label="Close">×</button></h2><div class="body">${body}</div>${foot ? `<div class="foot">${foot}</div>` : ''}</section>`;
const pick = (key: string, label: string, options: string, cls = '') => `<label class="row ${cls}">${label}<select data-sel="${key}">${options}</select></label>`;
const tabs = (all: readonly (readonly [id: string, label: string, html: string])[]) => `<div class="tabs" role="tablist">${all.map(([id, label], i) => `<button role="tab" data-tab="${id}" class="${i ? '' : 'on'}">${label}</button>`).join('')}</div>${all.map(([id, , html], i) => `<div class="sheet${i ? ' hidden' : ''}" data-sheet="${id}">${html}</div>`).join('')}`;
/** The one form for all ways to start a game. What differs is shown by `data-kind` on the window. */
type Kind = 'quick' | 'create' | 'offline';
const GAME: Record<Kind, { title: string; go: string; note: string }> = {
  quick: { title: 'Play Now', go: 'Play', note: 'Joins the fullest open match on this map, or opens one. Bots fill the empty places.' },
  create: { title: 'Create Server', go: 'Start', note: 'Real players only, up to 5 against 5. You start the match when you want, full or not. Then the sides are locked, and a player who loses the connection keeps the seat.' },
  offline: { title: 'Practice with Bots', go: 'Start', note: 'Runs on this computer only. The menu pauses the game.' },
};
const KEYS = [
  ['W A S D', 'Move'], ['Arrows', 'Move, turn'], ['Space', 'Jump'], ['Ctrl or V', 'Crouch'], ['Shift', 'Walk quietly'], ['Mouse 1', 'Fire, throw, slash'], ['Mouse 2', 'Scope, stab, short throw'], ['While dead', 'Mouse 1 and 2: next, previous player. Space: change view'],
  ['R', 'Reload'], ['E', 'Use: plant, defuse, swap gun'], ['1 to 5', 'Weapon slots'], ['Wheel, [ and ]', 'Previous, next weapon'], ['Q', 'Last weapon'], ['G', 'Drop weapon'], ['F', 'Flashlight'],
  ['B', 'Buy menu'], ['O', 'Buy equipment'], [', and .', 'Buy primary, secondary ammo'], ['F1, F2', 'Auto-buy, re-buy'],
  ['Z, X, C', 'Radio menus'], ['Y, U', 'Chat, team chat'], ['M', 'Choose team'], ['Tab', 'Scoreboard'],
  ['L', 'Inspect weapon'], ['J, K', 'Accept or refuse an invite'], ['P', 'Warm-up: ready, or start the match as its host'], ['F3', 'Performance'], ['Esc', 'Menu'],
] as const;

/** Main and pause menu: commands at the bottom left, windows in the middle, everyone online at the right. */
export class Menu {
  private readonly el: HTMLElement;
  private readonly store: SettingsStore;
  private readonly hooks: MenuHooks;
  private readonly lobby: Lobby;
  private inGame = false;
  private busy = false;
  private window = '';
  /** What happens once a side is picked. */
  private onTeam: ((t: Team) => void) | null = null;
  private afterName: (() => void) | null = null;

  constructor(el: HTMLElement, store: SettingsStore, lobby: Lobby, device: string, hooks: MenuHooks) {
    this.el = el; this.store = store; this.hooks = hooks; this.lobby = lobby;
    const s = store.get();
    const mode = pick('mode', 'Game type', opt('bomb', 'Bomb defusal', s.mode) + opt('tdm', 'Team deathmatch', s.mode)), bots = Math.max(1, s.bots);
    el.innerHTML = `
      <nav>
        <p class="msg" role="status" data-msg></p>
        <div data-game class="hidden"><button data-do="resume">Resume Game</button><button data-do="leave">Disconnect</button><button data-do="change">Change Team</button><button data-win-open="invite" data-net>Invite Players</button><hr></div>
        <div data-lobby><button data-do="open-quick">Play Now</button><button data-do="open-create">Create Server</button><button data-win-open="servers">Find Servers</button><button data-do="open-offline">Practice with Bots</button><hr></div>
        <button data-win-open="options">Options</button>
        <h1>SANDLINE</h1>
      </nav>
      <aside class="win online"><h2><span data-count>Players online</span></h2><div class="body">
        <div class="who"><span data-me></span><button data-win-open="name">Change name</button></div>
        <ul data-people></ul>
        <div class="log" data-log role="log"></div>
        <form data-say><input maxlength="160" placeholder="Message, or /help" aria-label="Chat message" autocomplete="off"><button>Send</button></form>
        <footer data-server></footer></div></aside>
      ${win('name', 'Player Name', '<form id="nameform" data-nameform><label>Enter your name<input data-name maxlength="16" autocomplete="off" spellcheck="false"></label><p class="note">Other players see this name.</p></form>', '<button form="nameform">OK</button>', 'small')}
      ${win('game', 'Create Server', `<div class="choose"><div><label id="maplabel">Map</label><div class="list" role="listbox" aria-labelledby="maplabel" data-maps>${MAPS.map((m) => `<button role="option" data-map="${m.id}">${m.id}</button>`).join('')}</div></div>
          <figure><img data-mapshot width="480" height="270" alt=""><figcaption><b data-maptitle></b><span data-mapabout></span></figcaption></figure></div>
        ${mode}
        <label class="row for-offline">Players per team<input data-num="bots" type="range" min="1" max="5" step="1" value="${bots}"><output>${bots}</output></label>
        ${pick('difficulty', 'Bot skill', opt('easy', 'Easy', s.difficulty) + opt('normal', 'Normal', s.difficulty) + opt('hard', 'Hard', s.difficulty), 'for-offline')}
        <label class="check for-create"><input data-private type="checkbox">Private: join by invite or code only</label>
        <label class="check for-create"><input data-watch type="checkbox">Allow spectators</label>
        <p class="note" data-gamenote></p>`, '<button data-do="start" class="default" data-gamego>Start</button><button data-do="close">Cancel</button>', 'game')}
      ${win('servers', 'Servers', `${tabs([
        ['here', 'This server', '<div class="table"><table><thead><tr><th>Servers <span data-matchcount></span></th><th>Game</th><th>Players</th><th>Map</th><th>Score</th></tr></thead><tbody data-matches></tbody></table></div>'],
        ['saved', 'Favorites', '<div class="table"><table><thead><tr><th>Address</th><th>Matches</th><th>Players</th><th>Latency</th></tr></thead><tbody data-saved></tbody></table></div>'],
      ])}<p class="note" data-srvnote role="status"></p>`, '<label>IP address or match code<input data-code maxlength="200" aria-label="IP address or match code" autocomplete="off" autocapitalize="off" spellcheck="false"></label><button data-do="favorite" data-favorite disabled>Add to favorites</button><button data-do="refresh" data-refresh class="hidden">Refresh</button><span></span><button data-do="connect" class="default" data-connect disabled>Connect</button>', 'servers')}
      ${win('invite', 'Invite Players', '<p>Click Invite next to a name in the online list, or send this link:</p><input readonly data-link aria-label="Invite link"><p class="note" data-linknote></p>', '<button data-do="copy" class="default">Copy link</button><button data-do="close">Close</button>')}
      ${win('options', 'Options', tabs([
        ['multi', 'Multiplayer', `<div class="who"><span>Player name: <b data-me2></b></span><button data-win-open="name">Change name</button></div><h3>Crosshair</h3><div class="cross"><div class="xhair" data-xhair><i class="ch-t"></i><i class="ch-b"></i><i class="ch-l"></i><i class="ch-r"></i><i class="ch-dot"></i></div><div>
          <label class="row">Colour<input data-color type="color" value="${s.crosshairColor}"></label>${range('crosshairSize', 'Length', 1, 20, 1, s.crosshairSize)}${range('crosshairGap', 'Gap', 0, 16, 1, s.crosshairGap)}${range('crosshairThickness', 'Thickness', 1, 6, 1, s.crosshairThickness)}${check('crosshairDot', 'Centre dot', s.crosshairDot)}</div></div>`],
        ['keys', 'Keyboard', `<div class="table"><table><thead><tr><th>Action</th><th>Key/Button</th></tr></thead><tbody>${KEYS.map(([k, d]) => `<tr><td>${d}</td><td>${k}</td></tr>`).join('')}</tbody></table></div>`],
        ['chat', 'Chat commands', `<div class="table"><table><thead><tr><th>Command</th><th>What it does</th><th>Who</th></tr></thead><tbody>${COMMANDS.map((c) => `<tr><td>/${c.name}${c.args ? ` ${esc(c.args)}` : ''}</td><td>${c.about}</td><td>${c.host ? `Host${c.vote ? ', or vote' : ''}` : 'Everyone'}</td></tr>`).join('')}</tbody></table></div>`],
        ['mouse', 'Mouse', `${range('sensitivity', 'Mouse sensitivity (CS scale)', 0.1, 20, 0.1, s.sensitivity)}${check('invertY', 'Reverse mouse', s.invertY)}${check('rawInput', 'Raw mouse input', s.rawInput)}`],
        ['audio', 'Audio', range('volume', 'Volume', 0, 1, 0.05, s.volume)],
        ['video', 'Video', `${pick('quality', 'Quality', opt('low', 'Low, for weak computers', s.quality) + opt('medium', 'Medium, sharp and fast', s.quality) + opt('high', 'High, adds glow', s.quality) + opt('ultra', 'Ultra, adds soft shading', s.quality))}
          ${range('fov', 'Field of view', 75, 110, 1, s.fov)}${range('resolutionScale', 'Resolution scale', 0.5, 1, 0.05, s.resolutionScale)}
          ${check('autoScale', 'Keep the frame rate steady: fewer pixels and effects when needed', s.autoScale)}
          ${pick('gfx', 'Renderer, after a reload', opt('auto', 'Automatic', s.gfx) + opt('webgpu', 'WebGPU', s.gfx) + opt('webgl2', 'WebGL 2', s.gfx))}
          <p class="note">In use now: ${device === 'webgpu' ? 'WebGPU' : 'WebGL 2'}.</p>
          ${check('showSpeed', 'Show speed', s.showSpeed)}${check('showPerf', 'Show performance details (F3)', s.showPerf)}`],
      ]), '<a href="/assets/LICENSES.md" target="_blank" rel="noopener">Credits</a><span></span><button data-do="close" class="default">OK</button>', 'options')}
      <section class="vgui team hidden" data-win="team" role="dialog" aria-label="Select team"><h2>SELECT TEAM</h2>
        <div class="teams"><button data-team="T" class="T"><kbd>1</kbd>TERRORIST FORCE</button><button data-team="CT" class="CT"><kbd>2</kbd>CT FORCE</button><button data-team="auto"><kbd>5</kbd>AUTO-ASSIGN</button><button data-team="spec"><kbd>6</kbd>SPECTATE</button><button data-do="close"><kbd>0</kbd>CANCEL</button></div>
        <div class="brief"><img data-briefshot width="480" height="270" alt=""><h3 data-mapname></h3><p>Terrorists carry the C4 and must blow up bomb site A or B. Counter-Terrorists must stop them, or defuse the bomb.</p><p>Green arrows mark your team. Enemies have a red outline.</p></div></section>`;

    const $ = <T extends HTMLElement>(q: string) => el.querySelector<T>(q)!;
    const code = $<HTMLInputElement>('[data-code]');
    code.addEventListener('input', () => this.typed());
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.go('connect'); });
    $('[data-nameform]').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = $<HTMLInputElement>('[data-name]').value.trim();
      if (!n) return;
      store.update({ name: n });
      const next = this.afterName;
      this.afterName = null;
      this.show('');
      this.draw();
      next?.();
    });
    $('[data-say]').addEventListener('submit', (e) => {
      e.preventDefault();
      const i = $<HTMLInputElement>('[data-say] input');
      if (i.value.trim()) this.say(i.value.trim());
      i.value = '';
    });
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button, tr[data-row]');
      if (!b) return;
      const d = b.dataset;
      if (d.winOpen !== undefined) this.show(d.winOpen);
      else if (d.do) this.go(d.do);
      else if (d.team) this.pick(d.team as Team);
      else if (d.tab) this.tab(b.closest<HTMLElement>('.win')!, d.tab);
      else if (d.row) this.choose(d.row);
      else if (d.map) { store.update({ map: mapId(d.map) }); this.modes(); }
      else if (d.join) this.join(d.join);
      else if (d.invite) this.invite(Number(d.invite));
    });
    el.addEventListener('dblclick', (e) => {
      const t = e.target as HTMLElement, row = t.closest<HTMLElement>('tr[data-row]');
      if (row) void this.connect(row.dataset.row!); else if (t.closest('[data-map]')) this.go('start');
    });
    // Lists work with the arrow keys and Enter.
    el.addEventListener('keydown', (e) => {
      const at = (e.target as HTMLElement).closest<HTMLElement>('[data-map], tr[data-row]');
      if (!at) return;
      const to = (e.key === 'ArrowDown' ? at.nextElementSibling : e.key === 'ArrowUp' ? at.previousElementSibling : null) as HTMLElement | null;
      if (to) { e.preventDefault(); to.focus(); to.click(); } else if (e.key === 'Enter') { e.preventDefault(); if (at.dataset.row) void this.connect(at.dataset.row); else this.go('start'); }
    });
    this.drag();
    document.addEventListener('keydown', (e) => {
      if (el.classList.contains('closed') || e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape' && this.window !== 'name') this.show('');
      if (this.window !== 'team') return;
      if (e.key === '1') this.pick('T'); else if (e.key === '2') this.pick('CT'); else if (e.key === '5') this.pick('auto'); else if (e.key === '6') this.pick('spec'); else if (e.key === '0') this.show('');
    });
    for (const i of el.querySelectorAll<HTMLInputElement>('[data-num]')) i.addEventListener('input', () => { i.nextElementSibling!.textContent = i.value; store.update({ [i.dataset.num as NumKey]: Number(i.value) }); });
    for (const i of el.querySelectorAll<HTMLInputElement>('[data-bool]')) i.addEventListener('change', () => store.update({ [i.dataset.bool as BoolKey]: i.checked }));
    for (const i of el.querySelectorAll<HTMLSelectElement>('[data-sel]')) i.addEventListener('change', () => { store.update({ [i.dataset.sel!]: i.value } as Partial<Settings>); this.modes(); });
    $<HTMLInputElement>('[data-color]').addEventListener('input', (e) => store.update({ crosshairColor: (e.target as HTMLInputElement).value }));

    lobby.onChange = () => this.queueDraw();
    this.modes();
    store.onChange(() => this.cross());
    this.cross();
    lobby.onOpened = (m) => this.log(`<b>${esc(m.title)}</b> is open: ${esc(MAPS.find((k) => k.id === m.map)?.title ?? m.map)}, ${m.mode === 'tdm' ? 'deathmatch' : 'bomb defusal'} <button data-join="${esc(m.code)}">Join</button>`);
    lobby.onChat = (from, text) => this.log(`<b>${esc(from)}</b> : ${esc(text)}`);
    this.draw();
    const room = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    const first = room ? () => { this.message(`Joining match ${room}. Pick a side.`); this.ask((team) => ({ kind: 'join', code: room, team })); } : null;
    if (s.name) first?.(); else { this.afterName = first; this.show('name'); }
  }

  /** Show the chosen map and game type everywhere they appear. */
  private modes(): void {
    const { mode, map } = this.store.get(), m = MAPS.find((k) => k.id === map)!, $ = (q: string) => this.el.querySelector<HTMLElement>(q)!;
    for (const b of this.el.querySelectorAll<HTMLElement>('[data-map]')) { const on = b.dataset.map === map; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    for (const i of this.el.querySelectorAll<HTMLSelectElement>('[data-sel=mode]')) i.value = mode;
    ($('[data-mapshot]') as HTMLImageElement).src = shot(map);
    $('[data-maptitle]').textContent = m.title;
    $('[data-mapabout]').textContent = m.about;
  }

  /** The crosshair in the options, drawn as in the game. */
  private cross(): void {
    const s = this.store.get(), x = this.el.querySelector<HTMLElement>('[data-xhair]')!;
    x.style.setProperty('--ch-gap', `${s.crosshairGap}px`);
    x.classList.toggle('dot', s.crosshairDot);
  }

  private kind: Kind = 'create';
  private openGame(kind: Kind): void {
    const g = GAME[(this.kind = kind)], w = this.el.querySelector<HTMLElement>('[data-win=game]')!;
    w.dataset.kind = kind;
    w.querySelector('[data-title]')!.textContent = g.title;
    w.querySelector('[data-gamenote]')!.textContent = g.note;
    w.querySelector('[data-gamego]')!.textContent = g.go;
    this.show('game');
    w.querySelector<HTMLElement>('[data-map].on')?.focus();
  }

  private tab(w: HTMLElement, id: string): void {
    for (const b of w.querySelectorAll<HTMLElement>('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === id); b.setAttribute('aria-selected', String(b.dataset.tab === id)); }
    for (const n of w.querySelectorAll<HTMLElement>('[data-sheet]')) n.classList.toggle('hidden', n.dataset.sheet !== id);
    if (w.dataset.win !== 'servers') return;
    this.el.querySelector('[data-refresh]')!.classList.toggle('hidden', id !== 'saved');
    if (id === 'saved') void this.askSaved();
  }

  /** Connect goes to what the field says: choosing a line of a list writes it there. */
  private choose(to: string): void {
    const short = to.replace(/^https?:\/\//, ''), t = parseTarget(short);
    this.el.querySelector<HTMLInputElement>('[data-code]')!.value = t && 'origin' in t && t.origin !== to ? to : short;
    this.typed();
  }
  private typed(): void {
    const t = parseTarget(this.el.querySelector<HTMLInputElement>('[data-code]')!.value), fav = this.el.querySelector<HTMLButtonElement>('[data-favorite]')!, other = !!t && 'origin' in t;
    for (const r of this.el.querySelectorAll<HTMLElement>('tr[data-row]')) r.classList.toggle('on', !!t && r.dataset.row === ('code' in t ? t.code : t.origin));
    this.el.querySelector<HTMLButtonElement>('[data-connect]')!.disabled = !t;
    fav.disabled = !other;
    fav.textContent = other && savedServers().includes(t.origin) ? 'Remove favorite' : 'Add to favorites';
  }

  /** What the saved servers answered. Missing: still waiting. */
  private readonly status = new Map<string, ServerStatus | null>();
  private async askSaved(): Promise<void> {
    this.status.clear();
    this.drawSaved();
    await Promise.all(savedServers().map(async (o) => { this.status.set(o, canAsk(o) ? await queryServer(o) : null); this.drawSaved(); }));
  }
  private drawSaved(): void {
    const line = (o: string) => {
      const s = this.status.get(o), open = s?.matches ?? [];
      return `<tr data-row="${esc(o)}" tabindex="0"><td>${esc(o.replace(/^http:\/\//, ''))}</td><td>${s ? open.length : ''}</td><td>${s ? open.reduce((n, m) => n + m.humans, 0) : ''}</td><td>${s === undefined ? 'Asking' : s ? s.ping : canAsk(o) ? 'No answer' : 'Unknown'}</td></tr>`;
    };
    this.el.querySelector('[data-saved]')!.innerHTML = savedServers().map(line).join('') || '<tr><td colspan="4" class="empty">No favorites yet. Type an IP address below and press Add to favorites.</td></tr>';
    this.typed();
  }

  /** Shown in the server window, or beside the menu when that is closed. */
  private srvNote(s: string): void { this.message(this.window === 'servers' ? '' : s); this.el.querySelector('[data-srvnote]')!.textContent = s; }

  /** By match code on this server, or by address to another one, as "connect" did in the console. */
  async connect(text: string): Promise<void> {
    const t = parseTarget(text);
    if (!t) { this.srvNote(`"${text}" is no IP address and no match code. Write 192.168.1.20, 192.168.1.20:5290 or a code of 5 letters.`); return; }
    if ('code' in t) { this.srvNote(''); this.join(t.code); return; }
    if (t.origin === location.origin || t.host === this.lobby.address) {
      if (t.room) { this.srvNote(''); this.join(t.room); } else this.srvNote('You are on this server already.');
      return;
    }
    if (this.busy) return;
    this.busy = true;
    this.srvNote(`Connecting to ${t.host}…`);
    // A page that cannot be reached would lose this one, so look first.
    const there = !canAsk(t.origin) || (await queryServer(t.origin));
    this.busy = false;
    if (!there) { this.srvNote(`No game server answers at ${t.host}. Check the address, that the server runs, and that its port is open.`); return; }
    location.assign(`${t.origin}/${t.room ? `?room=${t.room}` : ''}`);
  }
  private join(code: string): void { this.ask((team) => ({ kind: 'join', code, team })); }

  /** Windows move by their title bar and stay on the screen. */
  private drag(): void {
    this.el.addEventListener('pointerdown', (e) => {
      const bar = (e.target as HTMLElement).closest<HTMLElement>('[data-win] > h2'), w = bar?.parentElement;
      if (!bar || !w || !w.classList.contains('win') || (e.target as HTMLElement).closest('button')) return;
      const r = w.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      bar.setPointerCapture(e.pointerId);
      const move = (m: PointerEvent) => {
        w.style.transform = 'none';
        w.style.left = `${Math.max(0, Math.min(window.innerWidth - r.width, m.clientX - dx))}px`;
        w.style.top = `${Math.max(0, Math.min(window.innerHeight - r.height, m.clientY - dy))}px`;
      };
      const end = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', end); bar.removeEventListener('pointercancel', end); };
      bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
    });
    // A dragged window could end up outside a smaller browser window: back to the middle.
    window.addEventListener('resize', () => { for (const w of this.el.querySelectorAll<HTMLElement>('[data-win]')) w.style.transform = w.style.left = w.style.top = ''; });
  }

  /** A line typed in the online panel. Commands about a running match belong in the match. */
  private say(text: string): void {
    const c = parseCommand(text);
    if (!c) { this.lobby.send({ t: 'chat', text }); return; }
    switch (c.name || c.typed) {
      case 'help': for (const [k, d] of [['/map name', 'choose the map'], ['/play', 'play now'], ['/connect IP or code', 'go to a server or match'], ['/invite player', 'invite someone'], ['/name new name', 'change your name']]) this.log(`<b>${k}</b> ${d}`); this.note('More commands work in the chat of a match: see Options, Chat commands.'); return;
      case 'map': { const m = findMap(c.arg); if (!m) { this.note(`Maps: ${MAPS.map((k) => k.title).join(', ')}`); return; } this.store.update({ map: m.id }); this.modes(); this.note(`Map: ${m.title}`); if (!this.inGame) this.openGame(this.kind); return; }
      case 'play': if (!this.inGame) this.go('open-quick'); return;
      case 'team': if (/^[a-z0-9]{5}$/i.test(c.arg) && c.typed === 'join') this.join(c.arg.toUpperCase()); else this.note(c.typed === 'join' ? 'Write the match code: /join ABCDE' : 'Join a match first.'); return;
      case 'connect': if (c.arg) void this.connect(c.arg); else this.show('servers'); return;
      case 'invite': { const p = findNamed(this.lobby.people.filter((q) => q.id !== this.lobby.id), c.arg); if (p) this.invite(p.id); else this.note(`No single player online matches "${c.arg}".`); return; }
      case 'name': if (c.arg) { this.store.update({ name: c.arg.slice(0, 16) }); this.draw(); } else this.show('name'); return;
      default: this.note(c.name ? 'Type that in the chat of a match: Y during play.' : `Unknown command: /${c.typed}. Type /help.`);
    }
  }

  message(s: string): void { this.el.querySelector('[data-msg]')!.textContent = s; }

  /** Line in the online panel. `html` must already be escaped. */
  private log(html: string): void {
    const box = this.el.querySelector('[data-log]')!, d = document.createElement('div');
    d.innerHTML = html;
    box.appendChild(d);
    while (box.children.length > 60) box.firstChild!.remove();
    box.scrollTop = box.scrollHeight;
  }
  note(s: string): void { this.log(`<i>${esc(s)}</i>`); }

  private show(w: string): void {
    this.window = w;
    if (w !== 'team') this.onTeam = null;
    for (const n of this.el.querySelectorAll<HTMLElement>('[data-win]')) n.classList.toggle('hidden', n.dataset.win !== w);
    if (w === 'name') { const i = this.el.querySelector<HTMLInputElement>('[data-name]')!; i.value = this.store.get().name; i.focus(); i.select(); }
    this.el.querySelector('[data-win="name"] [data-do=close]')!.classList.toggle('hidden', !this.store.get().name);
    for (const n of this.el.querySelectorAll<HTMLElement>('nav [data-win-open]')) n.classList.toggle('on', n.dataset.winOpen === w);
    if (w === 'invite') this.el.querySelector<HTMLInputElement>('[data-link]')!.value = this.hooks.link() ?? '';
  }

  private pick(t: Team): void { const f = this.onTeam; this.show(''); f?.(t); }

  /** Choose a side, then start. */
  private ask(make: (t: Team) => PlayRequest, then?: () => void): void {
    this.show('team');
    const r = make('auto'), id = r.kind === 'join' ? this.lobby.matches.find((m) => m.code === r.code)?.map ?? '' : r.kind === 'quick' ? r.map : r.options.map;
    this.brief(id);
    this.onTeam = (t) => void this.play(make(t), then);
  }

  /** Picture and name of the map beside the choice of sides. */
  private brief(id: string): void {
    const m = MAPS.find((k) => k.id === id), img = this.el.querySelector<HTMLImageElement>('[data-briefshot]')!;
    this.el.querySelector('[data-mapname]')!.textContent = m?.title ?? 'Your orders';
    img.classList.toggle('hidden', !m);
    if (m) img.src = shot(m.id);
  }

  async play(r: PlayRequest, then?: () => void): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.message(r.kind === 'offline' ? '' : 'Connecting…');
    try { await this.hooks.play(r); this.message(''); then?.(); } catch (e) { this.message(e instanceof Error ? e.message : String(e)); } finally { this.busy = false; }
  }

  /** Invite someone; outside an online match this opens a new one first. */
  invite(id: number): void {
    const send = () => this.lobby.send({ t: 'invite', to: id });
    if (this.hooks.link()) { send(); return; }
    const s = this.store.get();
    this.ask((team) => ({ kind: 'create', options: { map: s.map, mode: s.mode, difficulty: s.difficulty, bots: 0, open: true, cup: true }, team }), send);
  }

  private go(what: string): void {
    const s = this.store.get();
    const options = (bots: number): RoomOptions => ({ map: s.map, mode: s.mode, difficulty: s.difficulty, bots, open: !this.el.querySelector<HTMLInputElement>('[data-private]')!.checked });
    const tick = (q: string) => this.el.querySelector<HTMLInputElement>(q)!.checked;
    switch (what) {
      case 'close': if (this.window !== 'name' || s.name) this.show(''); return;
      case 'resume': this.hooks.resume(); return;
      case 'leave': this.hooks.leave(); return;
      case 'change': this.show('team'); this.brief(this.hooks.map()); this.onTeam = (t) => { this.hooks.switchTeam(t); this.hooks.resume(); }; return;
      case 'open-quick': this.openGame('quick'); return;
      case 'open-create': this.openGame('create'); return;
      case 'open-offline': this.openGame('offline'); return;
      case 'start': this.go(this.kind); return;
      case 'connect': void this.connect(this.el.querySelector<HTMLInputElement>('[data-code]')!.value); return;
      case 'refresh': void this.askSaved(); return;
      case 'favorite': {
        const t = parseTarget(this.el.querySelector<HTMLInputElement>('[data-code]')!.value);
        if (!t || !('origin' in t)) return;
        saveServer(t.origin, !savedServers().includes(t.origin));
        this.tab(this.el.querySelector<HTMLElement>('[data-win=servers]')!, 'saved');
        return;
      }
      case 'quick': this.ask((team) => ({ kind: 'quick', mode: s.mode, map: s.map, team })); return;
      case 'create': this.ask((team) => ({ kind: 'create', options: { ...options(0), cup: true, watch: tick('[data-watch]') }, team })); return;
      case 'offline': this.ask((team) => ({ kind: 'offline', options: options(Math.max(1, s.bots)), team })); return;
      case 'copy': {
        const l = this.el.querySelector<HTMLInputElement>('[data-link]')!;
        l.select();
        const note = this.el.querySelector('[data-linknote]')!;
        // The clipboard API is missing on plain http pages other than localhost.
        (navigator.clipboard?.writeText(l.value) ?? Promise.reject(new Error())).then(() => { note.textContent = 'Link copied.'; }, () => { note.textContent = document.execCommand('copy') ? 'Link copied.' : 'Press Ctrl+C (Cmd+C on a Mac) to copy.'; });
      }
    }
  }

  private drawn = new Map<string, string>();
  private stale = false;
  /** Lobby messages come in bursts: draw at most once a frame, and not at all while the menu is closed. */
  private queueDraw(): void {
    if (this.stale) return;
    this.stale = true;
    if (!this.el.classList.contains('closed')) requestAnimationFrame(() => this.draw());
  }

  /** Button beside a name. After a refusal, or no answer, it is there again. */
  private inviteButton(id: number): string {
    const st = this.lobby.invites.get(id);
    return st === 'sent' ? '<button disabled>Invited</button>' : `<button data-invite="${id}">${st ? 'Invite again' : 'Invite'}</button>`;
  }

  /** Refresh everything that comes from the lobby. Only parts that changed touch the page. */
  private draw(): void {
    this.stale = false;
    const l = this.lobby, name = this.store.get().name;
    const set = (q: string, html: string) => { if (this.drawn.get(q) !== html) { this.drawn.set(q, html); this.el.querySelector(q)!.innerHTML = html; } };
    const offline = name ? 'Connecting to the game server. Practice works without it.' : 'Enter your name to see who is online.';
    set('[data-count]', l.online ? `Players online (${l.total})` : 'Players online');
    set('[data-me]', esc(name || 'No name yet'));
    set('[data-me2]', esc(name || 'none yet'));
    set('[data-people]', !l.online ? `<li class="empty">${offline}</li>`
      : [...l.people].sort((a, b) => Number(b.id === l.id) - Number(a.id === l.id)).map((p) => `<li><i class="${p.playing ? 'play' : ''}"></i><div><b>${esc(p.name)}</b>${p.id === l.id ? ' (you)' : ''}<small>${{ sent: 'Waiting for an answer', quiet: 'No answer yet', no: 'Declined your invite' }[l.invites.get(p.id)!] ?? `${p.playing ? 'In match' : 'In menu'} · ${esc(p.device)}`}${p.ip ? ` · ${/^(127\.|::1$)/.test(p.ip) ? 'this computer' : esc(p.ip)}` : ''}</small></div>${p.id === l.id ? '' : `${p.code ? `<button data-join="${p.code}">Join</button>` : ''}${this.inviteButton(p.id)}`}</li>`).join('')
        + (l.total > l.people.length ? `<li class="empty">and ${l.total - l.people.length} more</li>` : ''));
    set('[data-server]', `Server ${esc(l.address)}${l.owner ? '<br>You are the host. Only you see player addresses.' : ''}`);
    // A match announced in the chat can be over by now.
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-log] [data-join]')) b.disabled = !l.matches.some((m) => m.code === b.dataset.join);
    set('[data-matchcount]', `(${l.matches.length})`);
    set('[data-matches]', l.matches.map((m) => `<tr data-row="${m.code}" tabindex="0"><td>${esc(m.title)}</td><td>${m.mode === 'tdm' ? 'Deathmatch' : 'Bomb defusal'}</td><td>${m.humans} / ${m.max}${m.bots ? ` + ${m.bots} bots` : ''}</td><td>${esc(m.map)}</td><td>${m.score[0]} : ${m.score[1]}</td></tr>`).join('')
      || `<tr><td colspan="5" class="empty">${l.online ? 'No servers yet. Create one, or press Play Now.' : offline}</td></tr>`);
    this.typed();
    if (!this.el.querySelector('[data-srvnote]')!.textContent && name) this.el.querySelector('[data-srvnote]')!.textContent = `Address of this server: ${l.address}`;
  }

  setInGame(v: boolean): void {
    this.inGame = v;
    this.el.querySelector('[data-game]')!.classList.toggle('hidden', !v);
    this.el.querySelector('[data-lobby]')!.classList.toggle('hidden', v);
    this.el.querySelector('[data-net]')!.classList.toggle('hidden', !this.hooks.link());
  }

  setOpen(open: boolean): void {
    this.el.classList.toggle('closed', !open);
    this.el.classList.toggle('over', this.inGame);
    if (open) { this.setInGame(this.inGame); if (this.stale) this.draw(); }
    else if (this.window !== 'name') this.show('');
  }
}

