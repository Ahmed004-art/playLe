/**
 * Find the Marble - approved rules (owner decisions, see
 * docs/decisions/ADR-029-find-the-marble-game-module.md):
 * - three cups; each round the hider secretly hides the marble under one,
 *   then the seeker makes one guess; a find scores the seeker 1 point;
 * - roles swap every round, `playerOrder[0]` seeks first;
 * - six seeking rounds each (12 rounds); the match ends as soon as one side
 *   cannot be caught;
 * - level after 12: sudden-death pairs, decided only when one player finds the
 *   marble and the other does not, at most 5; still level is a draw;
 * - a player who does not choose in time forfeits (platform turn timer).
 */

export const CUPS = 3;
export const REGULATION_ROUNDS_EACH = 6;
export const MAX_SUDDEN_DEATH_PAIRS = 5;

/** One resolved round; both choices recorded only once it is resolved. */
export interface MarbleRound {
  /** 1-based number of the round in the match. */
  number: number;
  seekerUserId: string;
  hiderUserId: string;
  /** The cup the marble was under (1-3). */
  hiddenCup: number;
  /** The cup the seeker picked (1-3). */
  guessedCup: number;
  found: boolean;
}

/**
 * Server-authoritative state, persisted opaquely in `Match.state`. The one
 * secret is `pendingCup`: the hider's cup for the round in progress, shown
 * only to that hider (`viewStateFor`).
 */
export interface FindTheMarbleState {
  playerOrder: [string, string];
  rounds: MarbleRound[];
  pendingCup: number | null;
  /** Finds per player, indexed like `playerOrder`. */
  points: [number, number];
  winnerUserId: string | null;
  isDraw: boolean;
}

/** The hider's move. */
export interface MarbleHide {
  hide: number;
}

/** The seeker's move. */
export interface MarbleGuess {
  guess: number;
}

export type FindTheMarbleMove = MarbleHide | MarbleGuess;

/** What a player (or the room) is shown. */
export interface FindTheMarbleView extends Omit<
  FindTheMarbleState,
  'pendingCup'
> {
  seekerUserId: string | null;
  hiderUserId: string | null;
  hiderHasChosen: boolean;
  /** 1-based number of the round in progress (the last round once over). */
  roundNumber: number;
  inSuddenDeath: boolean;
  pendingCup?: number;
}
