import { MAPS, type MapId } from '../map/index.ts';

/**
 * Chat commands, typed as "/map dust" or "!map dust". The page uses this list for help and completion; the room
 * decides who may do what. `host`: whoever opened the match. In a match nobody owns, map, mode, restart and kick
 * are put to a vote instead.
 */
export interface Command { name: string; alias?: readonly string[]; args?: string; about: string; host?: boolean; vote?: boolean }

export const COMMANDS: readonly Command[] = [
  { name: 'help', alias: ['commands', '?'], about: 'Show this list' },
  { name: 'menu', alias: ['admin'], about: 'Commands as a numbered menu' },
  { name: 'team', alias: ['join'], args: 't | ct | auto | spec', about: 'Change side' },
  { name: 'ready', alias: ['r'], about: 'Ready, or not ready, in the warm-up' },
  { name: 'invite', args: 'player', about: 'Invite someone who is online' },
  { name: 'connect', args: 'IP or code', about: 'Go to another server or match' },
  { name: 'name', args: 'new name', about: 'Change your name' },
  { name: 'score', about: 'Score and round' },
  { name: 'timeleft', alias: ['time'], about: 'Time left' },
  { name: 'rs', alias: ['resetscore'], about: 'Reset your own score' },
  { name: 'yes', alias: ['y'], about: 'Vote yes' },
  { name: 'no', alias: ['n'], about: 'Vote no' },
  { name: 'map', alias: ['changelevel', 'votemap'], args: 'map', about: 'Change the map', host: true, vote: true },
  { name: 'mode', args: 'bomb | tdm', about: 'Change the game type', host: true, vote: true },
  { name: 'restart', alias: ['rr'], about: 'Start again at 0 : 0', host: true, vote: true },
  { name: 'kick', alias: ['votekick'], args: 'player', about: 'Remove a player', host: true, vote: true },
  { name: 'start', alias: ['live'], about: 'Start the match', host: true },
  { name: 'warmup', alias: ['stop'], about: 'End the match, back to the warm-up', host: true },
  { name: 'pause', about: 'Pause in the next freeze time', host: true },
  { name: 'resume', alias: ['unpause'], about: 'Go on after a pause', host: true },
  { name: 'move', args: 'player t | ct | spec', about: 'Put a player on a side', host: true },
  { name: 'swap', about: 'Swap both sides', host: true },
  { name: 'host', args: 'player', about: 'Make someone else the host', host: true },
  { name: 'private', args: 'on | off', about: 'Hide the match from the server list', host: true },
  { name: 'spectators', alias: ['watch'], args: 'on | off', about: 'Let people watch', host: true },
  { name: 'bots', args: '1 to 5', about: 'Players per team, in practice', host: true },
  { name: 'skill', args: 'easy | normal | hard', about: 'Bot skill, in practice', host: true },
];

/** Reads a chat line. Null when it is ordinary talk, such as "!" or "/ 2". `name` is empty for an unknown command. */
export function parseCommand(line: string): { name: string; typed: string; arg: string } | null {
  const m = /^\s*[/!]([a-z?]+)(?:\s+(.*))?$/i.exec(line);
  if (!m) return null;
  const typed = m[1].toLowerCase();
  return { typed, name: COMMANDS.find((c) => c.name === typed || c.alias?.includes(typed))?.name ?? '', arg: (m[2] ?? '').trim() };
}

const plain = (s: string) => s.toLowerCase().replace(/^de_/, '').replace(/[^a-z0-9]/g, '');

/** "polar", "de_polar", "dust" and "Dust II" all find their map. */
export function findMap(text: string): { id: MapId; title: string } | null {
  const q = plain(text);
  if (!q) return null;
  return MAPS.find((m) => plain(m.id) === q || plain(m.title) === q) ?? MAPS.find((m) => plain(m.id).startsWith(q) || plain(m.title).startsWith(q)) ?? null;
}

/** The one thing whose name is `text`, or else the only one that starts with it, or contains it. */
export function findNamed<T extends { name: string }>(list: readonly T[], text: string): T | null {
  const q = text.toLowerCase();
  if (!q) return null;
  for (const test of [(n: string) => n === q, (n: string) => n.startsWith(q), (n: string) => n.includes(q)]) {
    const hit = list.filter((p) => test(p.name.toLowerCase()));
    if (hit.length) return hit.length === 1 ? hit[0] : null;
  }
  return null;
}

export function sideOf(text: string): 'T' | 'CT' | 'auto' | 'spec' | null {
  const s = text.toLowerCase();
  return ['t', 'terrorist', 'terrorists', '1'].includes(s) ? 'T' : ['ct', 'counter-terrorist', 'counter-terrorists', '2'].includes(s) ? 'CT'
    : ['auto', '5'].includes(s) ? 'auto' : ['spec', 'spectate', 'spectator', '6'].includes(s) ? 'spec' : null;
}
