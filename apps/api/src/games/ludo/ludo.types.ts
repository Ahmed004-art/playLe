/**
 * Ludo - approved rules (owner decisions, see
 * docs/decisions/ADR-030-ludo-and-multiplayer-elimination.md):
 * - 2, 3 or 4 players; four tokens each; two players sit on opposite seats;
 * - the server rolls the die and picks the first player at random; turns go
 *   clockwise by seat;
 * - only a 6 brings a token out of the yard, onto its own start square;
 * - each token goes once round the 52-square track (progress 0-50), up its
 *   own 5-square home column (51-55) and home (56), by exact roll only;
 * - a move is compulsory when one exists; a single possible move is played
 *   automatically; with none the turn passes;
 * - landing on a single opponent token on a non-safe square captures it (back
 *   to its yard); 8 safe squares (the 4 start squares and 4 stars); no
 *   blockades;
 * - a 6, a capture or a token reaching home earns one more roll; a third 6 in
 *   a row is cancelled and ends the turn;
 * - the first player with all four tokens home wins; nothing else is ranked.
 */

export const TOKENS_PER_PLAYER = 4;
export const TRACK_SQUARES = 52;
export const SEAT_OFFSET = 13;
/** Progress of a token on its last track square, before its home column. */
export const LAST_TRACK_PROGRESS = 50;
/** Progress of a token that is home. */
export const HOME_PROGRESS = 56;
/** Progress of a token in its yard. */
export const YARD = -1;
export const DIE_FACES = 6;
export const MAX_SIXES_IN_A_ROW = 3;
/** Absolute track squares where no capture can happen. */
export const SAFE_SQUARES: readonly number[] = [0, 8, 13, 21, 26, 34, 39, 47];
/** How many recent events the state keeps for display. */
export const EVENT_LOG_SIZE = 12;

/** Seats used for each player count; two players sit opposite each other. */
export const SEATS_FOR_PLAYER_COUNT: Record<number, number[]> = {
  2: [0, 2],
  3: [0, 1, 2],
  4: [0, 1, 2, 3],
};

/** The absolute track square of a token of `seat` at track `progress`. */
export function trackSquare(seat: number, progress: number): number {
  return (seat * SEAT_OFFSET + progress) % TRACK_SQUARES;
}

export interface LudoPlayer {
  userId: string;
  /** 0-3, clockwise; fixes the start square and home column. */
  seat: number;
  /** Progress of each token: `YARD`, 0-55 on the way, `HOME_PROGRESS`. */
  tokens: number[];
  eliminated: boolean;
}

export interface LudoCapture {
  userId: string;
  token: number;
}

export type LudoEvent =
  | { kind: 'ROLL'; userId: string; value: number }
  | {
      kind: 'MOVE';
      userId: string;
      token: number;
      from: number;
      to: number;
      captured: LudoCapture[];
      auto: boolean;
    }
  | { kind: 'NO_MOVE'; userId: string }
  | { kind: 'THIRD_SIX'; userId: string }
  | { kind: 'ELIMINATED'; userId: string };

/** Server-authoritative state, persisted opaquely in `Match.state`. */
export interface LudoState {
  /** In clockwise seat order. */
  players: LudoPlayer[];
  /** Index into `players` of the player on turn. */
  currentIndex: number;
  /** `ROLL`: waiting for a roll; `MOVE`: waiting for a token choice. */
  phase: 'ROLL' | 'MOVE';
  /** The roll waiting to be played (`MOVE` phase only). */
  dice: number | null;
  /** Consecutive 6s rolled by the player on turn. */
  sixesInRow: number;
  /** The most recent events, oldest first, at most `EVENT_LOG_SIZE`. */
  events: LudoEvent[];
  winnerUserId: string | null;
  /** Ludo has no draw; always `false`. */
  isDraw: boolean;
}

export interface LudoRollMove {
  action: 'roll';
}

export interface LudoTokenMove {
  action: 'move';
  token: number;
}

export type LudoMove = LudoRollMove | LudoTokenMove;

/** What every player (and the room) is shown: nothing in Ludo is hidden. */
export interface LudoView extends LudoState {
  currentTurnUserId: string | null;
  /** Tokens the player on turn may move with `dice` (`MOVE` phase only). */
  legalTokens: number[];
}
