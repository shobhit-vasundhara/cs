import { COMMANDS, findNamed, parseCommand, type Command } from '@sandline/shared/net/commands.ts';
import { MAPS } from '@sandline/shared/map/index.ts';
import type { ClientGame } from '../game/client-game.ts';
import type { Input } from '../input/input.ts';
import type { Lobby } from '../net/lobby.ts';
import type { SettingsStore } from '../settings/settings.ts';
import type { Hud } from './hud.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SOLO_ONLY = ['bots', 'skill'];
const HOSTED_ONLY = ['ready', 'start', 'warmup', 'pause', 'resume', 'move', 'swap', 'host', 'private', 'spectators'];
const ONLINE_ONLY = ['invite', 'kick', 'yes', 'no', ...HOSTED_ONLY];
const MAX_HINTS = 8;

export interface ChatDeps { game: ClientGame; hud: Hud; input: Input; lobby: Lobby; store: SettingsStore; invite(id: number): void; connect(to: string): void }

/**
 * The line at the bottom left where players talk and type commands. It opens over the game while the pointer stays
 * locked. After a / or ! it lists what fits; Tab completes. Commands that need a choice open a numbered menu.
 */
export class ChatLine {
  private readonly d: ChatDeps;
  private box: HTMLElement | null = null;

  constructor(d: ChatDeps) { this.d = d; }

  show(team: boolean, text = ''): void {
    const { game, hud, input } = this.d;
    if (this.box || !game.net) return;
    hud.buy.show(false);
    hud.menu.close();
    const box = document.createElement('div');
    this.box = box;
    box.id = 'say';
    box.innerHTML = `<ul></ul><label><span>${team ? 'say_team' : 'say'} :</span><input maxlength="120" autocomplete="off" spellcheck="false"></label>`;
    const field = box.querySelector('input')!, list = box.querySelector('ul')!;
    let hints: Hint[] = [], at = 0;
    const draw = () => { list.innerHTML = hints.map((h, i) => `<li class="${i === at ? 'on' : ''}"><b>${esc(h.show)}</b> ${esc(h.about)}</li>`).join(''); };
    const refresh = () => { hints = this.hints(field.value); at = 0; draw(); };
    const close = () => { if (this.box !== box) return; this.box = null; box.remove(); };
    input.releaseAll();
    field.value = text;
    field.addEventListener('input', refresh);
    field.addEventListener('keydown', (e) => {
      e.stopPropagation();
      // Still holding the key that opened the line.
      if (e.repeat && !field.value && e.key.length === 1) { e.preventDefault(); return; }
      if (e.key === 'Tab') { e.preventDefault(); if (hints[at]) { field.value = hints[at].fill; refresh(); } }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hints.length) { at = (at + (e.key === 'ArrowDown' ? 1 : hints.length - 1)) % hints.length; draw(); } }
      else if (e.key === 'Enter') { const line = field.value.trim(); close(); if (line) this.enter(line, team); }
      else if (e.key === 'Escape') close();
    });
    field.addEventListener('blur', close);
    // The key that opened the line is swallowed by Input, so typing can go on at once.
    document.body.appendChild(box);
    field.focus();
    refresh();
  }

  /** Commands that can do something here, for this player. */
  private usable(): Command[] {
    const net = this.d.game.net, solo = !!this.d.game.room, cup = !!net?.options?.cup, boss = this.boss;
    return COMMANDS.filter((c) => {
      if (solo) return !ONLINE_ONLY.includes(c.name);
      if (SOLO_ONLY.includes(c.name)) return false;
      if (!cup) return !HOSTED_ONLY.includes(c.name);
      return (!c.host || boss) && c.name !== 'yes' && c.name !== 'no';
    });
  }
  private get boss(): boolean { const n = this.d.game.net; return !!this.d.game.room || !!n?.roster.find((r) => r.id === n.id)?.host; }
  private get players(): { name: string }[] { const n = this.d.game.net; return n ? n.roster.filter((r) => !r.bot && !r.away && r.id !== n.id) : []; }
  private get online() { return this.d.lobby.people.filter((p) => p.id !== this.d.lobby.id); }

  private hints(line: string): Hint[] {
    const m = /^([/!])([a-z?]*)(\s+(.*))?$/i.exec(line);
    if (!m) return [];
    const [, mark, word, space, rest = ''] = m, w = word.toLowerCase();
    if (space === undefined) return this.usable().filter((c) => c.name.startsWith(w) || c.alias?.some((a) => w && a.startsWith(w))).slice(0, MAX_HINTS).map((c) => ({ show: `${mark}${c.name}${c.args ? ` ${c.args}` : ''}`, about: c.about, fill: `${mark}${c.name}${c.args ? ' ' : ''}` }));
    const c = parseCommand(line), q = rest.toLowerCase();
    const of = (all: { text: string; about?: string }[]): Hint[] => all.filter((a) => a.text.toLowerCase().includes(q) && a.text.toLowerCase() !== q).slice(0, MAX_HINTS).map((a) => ({ show: a.text, about: a.about ?? '', fill: `${mark}${word} ${a.text}` }));
    switch (c?.name) {
      case 'map': return of(MAPS.map((k) => ({ text: k.title, about: k.about })));
      case 'mode': return of([{ text: 'bomb', about: 'Bomb defusal' }, { text: 'tdm', about: 'Team deathmatch' }]);
      case 'team': return of([{ text: 't', about: 'Terrorists' }, { text: 'ct', about: 'Counter-Terrorists' }, { text: 'auto' }, { text: 'spec', about: 'Watch' }]);
      case 'skill': return of([{ text: 'easy' }, { text: 'normal' }, { text: 'hard' }]);
      case 'private': case 'spectators': return of([{ text: 'on' }, { text: 'off' }]);
      case 'kick': case 'host': return of(this.players.map((p) => ({ text: p.name })));
      case 'move': return of(this.players.flatMap((p) => ['t', 'ct', 'spec'].map((s) => ({ text: `${p.name} ${s}` }))));
      case 'invite': return of(this.online.map((p) => ({ text: p.name, about: p.playing ? 'In match' : 'In menu' })));
      default: return [];
    }
  }

  private send(text: string, team = false): void { this.d.game.net?.send({ t: 'chat', text, team }); }
  private say(text: string): void { this.d.hud.chat('', '', text, false); }

  /** What needs this page is done here. The rest, and all talk, goes to the match. */
  private enter(line: string, team: boolean): void {
    const c = parseCommand(line), { game, hud, store } = this.d;
    if (!c) { this.send(line, team); return; }
    switch (c.name) {
      case 'help': this.help(); return;
      case 'menu': this.menu(); return;
      case 'team': if (c.arg) this.send(line); else game.teamMenu(); return;
      case 'map': if (c.arg) this.send(line); else hud.menu.show('map', 'Change map', MAPS.map((m, i) => [i + 1, m.title] as const), (n) => this.send(`/map ${MAPS[n - 1].id}`)); return;
      case 'mode': if (c.arg) this.send(line); else hud.menu.show('mode', 'Change game type', [[1, 'Bomb defusal'], [2, 'Team deathmatch']], (n) => this.send(n === 1 ? '/mode bomb' : '/mode tdm')); return;
      case 'kick': case 'host': if (c.arg) this.send(line); else this.choose(c.name === 'kick' ? 'Remove a player' : 'New host', this.players, (p) => this.send(`/${c.name} ${p.name}`)); return;
      case 'invite': {
        if (game.room) { this.say('Invites work in online matches.'); return; }
        if (!c.arg) { this.choose('Invite a player', this.online, (p) => this.d.invite(p.id)); return; }
        const p = findNamed(this.online, c.arg);
        if (p) this.d.invite(p.id); else this.say(`No single player online matches "${c.arg}".`);
        return;
      }
      case 'connect':
        if (!c.arg) { this.say('Write it like this: /connect 192.168.1.20'); return; }
        // The answer, and the choice of sides, are in the menu.
        this.d.input.exitLock();
        this.d.connect(c.arg);
        return;
      case 'name':
        if (c.arg) store.update({ name: c.arg.slice(0, 16) });
        this.send(line);
        return;
      default: this.send(line);
    }
  }

  private choose<T extends { name: string }>(title: string, all: readonly T[], pick: (p: T) => void): void {
    if (!all.length) { this.say('Nobody else is here.'); return; }
    this.d.hud.menu.show('choose', title, all.slice(0, 9).map((p, i) => [i + 1, p.name] as const), (n) => pick(all[n - 1]));
  }

  private help(): void {
    const all = this.usable(), row = (c: Command) => `<p><b>/${c.name}${c.args ? ` <i>${esc(c.args)}</i>` : ''}</b><span>${esc(c.about)}</span></p>`;
    const mine = all.filter((c) => !c.host), host = all.filter((c) => c.host);
    this.d.hud.menu.page('help', 'Chat commands', `${mine.map(row).join('')}${host.length ? `<h4>${this.boss ? 'Host' : 'By vote'}</h4>${host.map(row).join('')}` : ''}`);
  }

  /** The host's commands by number. */
  private menu(): void {
    const names = this.d.game.room ? ['map', 'mode', 'restart', 'team', 'help'] : this.d.game.net?.options?.cup ? (this.boss ? ['start', 'map', 'mode', 'restart', 'pause', 'resume', 'swap', 'kick', 'help'] : ['ready', 'team', 'invite', 'help']) : ['map', 'mode', 'restart', 'kick', 'team', 'invite', 'help'];
    this.d.hud.menu.show('menu', 'Match menu', names.map((n, i) => [i + 1, n === 'help' ? 'All chat commands' : COMMANDS.find((c) => c.name === n)!.about] as const), (n) => this.enter(`/${names[n - 1]}`, false));
  }
}

interface Hint { show: string; about: string; /** What the line becomes with Tab. */ fill: string }
