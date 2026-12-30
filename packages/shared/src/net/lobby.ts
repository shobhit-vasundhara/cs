import type { GameMode } from '../game/rules.ts';

/**
 * Lobby messages: who is online, chat, invites and open matches. Every open
 * page holds one lobby connection, in the menu and during a match.
 */
export interface Person {
  id: number;
  name: string;
  /** Browser and system, e.g. "Chrome · Windows". */
  device: string;
  /** False in the main menu. */
  playing: boolean;
  /** Match code, for open matches only: private codes stay private. */
  code?: string;
  /** Sent only to the person running the server. */
  ip?: string;
}

export interface OpenMatch { code: string; title: string; mode: GameMode; map: string; humans: number; bots: number; max: number; round: number; score: [number, number] }

export type LobbyClientMsg =
  | { t: 'hello'; name: string; device: string }
  | { t: 'chat'; text: string }
  | { t: 'invite'; to: number }
  | { t: 'decline'; to: number }
  /** What kind of computer this is, how the game runs on it and what went wrong, for the log of the host. Other players never see it. */
  | { t: 'perf'; text: string };

export type LobbyServerMsg =
  /** `key` proves to the game socket which lobby person is joining. `lan` is the server's own address, for the host's invite links. */
  | { t: 'you'; id: number; key: string; owner: boolean; lan?: string }
  | { t: 'people'; list: Person[]; total: number }
  | { t: 'matches'; list: OpenMatch[] }
  | { t: 'chat'; from: string; text: string }
  /** Someone opened a match that everybody may join. Private ones are never announced. */
  | { t: 'opened'; match: OpenMatch }
  | { t: 'invite'; id: number; from: string; code: string; mode: GameMode }
  /** How an invite of yours stands. After 'no' the same person can be invited again at once. */
  | { t: 'invited'; id: number; state: 'sent' | 'no' }
  | { t: 'note'; text: string };

/** Seconds an invite stays on screen and valid. */
export const INVITE_SECONDS = 30;
