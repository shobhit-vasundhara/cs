import type { WeaponId } from '../weapons/defs.ts';

export type GameMode = 'bomb' | 'tdm';
export type TeamId = 'T' | 'CT';
export const otherTeam = (t: TeamId): TeamId => (t === 'T' ? 'CT' : 'T');

/** Times in seconds, money in dollars. Follows CS 1.6 competitive defaults, shortened to first-to-8. */
export const RULES = {
  freeze: 6, buyTime: 20, round: 115, roundEnd: 6, matchEnd: 12,
  bombTimer: 40, plantTime: 3, defuseTime: 10, defuseTimeKit: 5, defuseRange: 64,
  winScore: 8, halfRounds: 7,
  /** Hosted match at 7 to 7: rounds in pairs, one on each side, until somebody leads by two. After this many the next round decides. */
  overtimeRounds: 6, overtimeMoney: 10000,
  bombRadius: 1500, bombDamage: 500,
  /** `tdmExtra`: level when the time is up, the next kill wins for so long. */
  tdmScore: 60, tdmTime: 600, tdmExtra: 60, tdmRespawn: 3, tdmProtect: 1.5,
  money: { start: 800, max: 16000, kill: 300, knifeKill: 1500, win: 3250, loss: 1400, lossStep: 500, lossMax: 3400, plant: 800, objective: 300 },
  teamSize: 5,
  /** Hosted match: seconds a match may stand still, in all, for each player who lost the connection. */
  cupPause: 180,
} as const;

export type Phase = 'freeze' | 'live' | 'planted' | 'end' | 'over';
export type RoundReason = 'elim' | 'time' | 'bomb' | 'defuse' | 'score';

export interface BombInfo {
  state: 'none' | 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded';
  carrier: number;
  x: number; y: number; z: number;
  site: 'A' | 'B' | '';
  /** Match time of detonation once planted. */
  at: number;
}

export interface GroundItem { id: number; weapon: WeaponId; clip: number; reserve: number; x: number; y: number; z: number; yaw: number }

/** Slow-changing match state, sent as a whole when it changes. */
export interface MatchInfo {
  mode: GameMode;
  phase: Phase;
  /** One side has nobody on it: people may walk about and shoot, but no round is played and the clock stands still. */
  waiting: boolean;
  /** Hosted match: held in freeze time, by the host or until a player who lost the connection is back. */
  paused: boolean;
  /** Who asked for the pause, also while it still waits for the next freeze time. Empty when it is for a lost player. */
  pauseBy: string;
  /** Match time at which play goes on without the lost players. 0 when there is no limit. */
  pauseEnds: number;
  endsAt: number;
  buyUntil: number;
  round: number;
  scoreT: number;
  scoreCT: number;
  winner: TeamId | '';
  reason: RoundReason | '';
  mvp: string;
  bomb: BombInfo;
  items: GroundItem[];
}
