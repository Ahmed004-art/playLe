import type { Prisma } from '@prisma/client';

/** Returned by `GameModule.validateMove` — never throws for an invalid move. */
export interface MoveValidationResult {
  valid: boolean;
  reason?: string;
}

/** Returned by `GameModule.getResult` once `isFinished` is true. */
export interface GameResult {
  winnerUserId: string | null;
  isDraw: boolean;
}

/**
 * The contract every game implements. The generic match/command pipeline
 * (`MatchesService`) only ever talks to this interface — it never branches
 * on a specific `gameId`. See docs/decisions/ADR-015-game-module-architecture.md.
 *
 * `TState` is a plain, JSON-serializable object private to the game
 * module; the platform persists it opaquely in `Match.state` and never
 * inspects its shape.
 */
export interface GameModule<TState = unknown, TMove = unknown> {
  /** Must match a `Game.id` row in the catalog. */
  readonly gameId: string;
  readonly version: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  /**
   * Capability flags (Phase 9 — see ADR-024). The generic command
   * pipeline (`MatchesService`) checks these before accepting a
   * `RESIGN`/`DRAW_OFFER`/`DRAW_ACCEPT`/`DRAW_REJECT` command, rather
   * than assuming every game supports both — a future game that
   * genuinely cannot represent a draw (e.g. a game with no tie state)
   * sets `supportsDraws: false` and the command is rejected the same
   * way an out-of-turn move is.
   */
  readonly supportsResignation: boolean;
  readonly supportsDraws: boolean;

  createInitialState(playerUserIds: string[]): TState;

  /** The user who may submit the next move, or `null` once finished. */
  currentTurnUserId(state: TState): string | null;

  /**
   * Must handle a malformed/unknown `move` payload gracefully (return
   * `{ valid: false }`), never throw — a bad client payload is an
   * ordinary rejection, not a server error.
   */
  validateMove(
    state: TState,
    userId: string,
    move: unknown,
  ): MoveValidationResult;

  /** Only ever called after `validateMove` returned `valid: true`. */
  applyMove(state: TState, userId: string, move: TMove): TState;

  isFinished(state: TState): boolean;

  /** `null` until `isFinished(state)` is true. */
  getResult(state: TState): GameResult | null;

  serializeState(state: TState): Prisma.JsonValue;
  deserializeState(json: Prisma.JsonValue): TState;

  /**
   * Hidden information (ADR-027): what `viewerUserId` may see of the state -
   * `null` is the whole match room (realtime pushes). Every player-facing
   * response and push goes through it; admin views keep the full state. A
   * game with no hidden information omits it and the state is shown as is.
   */
  viewStateFor?(state: TState, viewerUserId: string | null): unknown;

  /**
   * Multi-player elimination (ADR-030). A game that implements both hooks
   * has a resignation, turn timeout or qualifying disconnect *eliminate* that
   * player instead of ending the match: the platform calls `eliminatePlayer`
   * and play continues until the game reports a result (the last player
   * standing). A game without them keeps the two-player behaviour, where any
   * of those ends the match for the opponent.
   */
  activePlayerIds?(state: TState): string[];
  /** Returns the state unchanged if `userId` is not an active player. */
  eliminatePlayer?(state: TState, userId: string): TState;
}

/** DI token for the multi-provider array of registered `GameModule`s. */
export const GAME_MODULES = Symbol('GAME_MODULES');
