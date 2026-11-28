/**
 * Penalty Shootout - approved rules (owner decisions, see
 * docs/decisions/ADR-027-penalty-shootout-game-module.md):
 * - 5 kicks each, alternating; the match ends as soon as one side cannot be
 *   caught;
 * - level after 5 each: sudden-death pairs, at most 5; still level: a draw;
 * - each kick: the goalkeeper secretly picks a direction, then the kicker
 *   picks one; a goal unless both picked the same direction;
 * - the player who does not choose in time forfeits (the platform turn
 *   timer).
 */

export const DIRECTIONS = ['LEFT', 'CENTER', 'RIGHT'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Kicks per player before sudden death. */
export const REGULATION_KICKS_EACH = 5;

/** Sudden-death pairs played at most before a level shootout is a draw. */
export const MAX_SUDDEN_DEATH_PAIRS = 5;

/** One resolved kick. Both choices are recorded only once it is resolved. */
export interface PenaltyKick {
  /** 1-based number of the kick in the shootout. */
  number: number;
  kickerUserId: string;
  keeperUserId: string;
  shot: Direction;
  dive: Direction;
  scored: boolean;
}

/**
 * Server-authoritative state, persisted opaquely in `Match.state`. The one
 * secret is `pendingDive`: the goalkeeper's choice for the kick in progress.
 * It never leaves the server except to that goalkeeper (`viewStateFor`).
 */
export interface PenaltyShootoutState {
  playerOrder: [string, string];
  /** Every resolved kick, oldest first. */
  kicks: PenaltyKick[];
  /** The goalkeeper's hidden choice for the kick in progress, once made. */
  pendingDive: Direction | null;
  /** Goals so far, aligned with `playerOrder`. */
  goals: [number, number];
  winnerUserId: string | null;
  isDraw: boolean;
}

/** The only legal move, for either role: `{ "direction": "LEFT" }`. */
export interface PenaltyShootoutMove {
  direction: Direction;
}

/**
 * What a player (or the room) is shown. `pendingDive` is present only for the
 * goalkeeper who chose it; everyone else just learns that a choice was made.
 */
export interface PenaltyShootoutView extends Omit<
  PenaltyShootoutState,
  'pendingDive'
> {
  kickerUserId: string | null;
  keeperUserId: string | null;
  keeperHasChosen: boolean;
  pendingDive?: Direction;
}
