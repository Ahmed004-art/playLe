import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  GameModule,
  GameResult,
  MoveValidationResult,
} from '../contracts/game-module.interface.js';
import { LUDO_RNG, type LudoRng } from './ludo-rng.js';
import {
  EVENT_LOG_SIZE,
  HOME_PROGRESS,
  LAST_TRACK_PROGRESS,
  MAX_SIXES_IN_A_ROW,
  SAFE_SQUARES,
  SEATS_FOR_PLAYER_COUNT,
  TOKENS_PER_PLAYER,
  YARD,
  trackSquare,
  type LudoCapture,
  type LudoEvent,
  type LudoMove,
  type LudoPlayer,
  type LudoState,
  type LudoView,
} from './ludo.types.js';

/**
 * Ludo (ADR-030) for 2, 3 or 4 players. Each turn is one or more commands on
 * the existing one-player-at-a-time pipeline: `{ action: 'roll' }` (the
 * server rolls), then, when more than one move is possible,
 * `{ action: 'move', token }`. Implements the optional elimination hooks, so a
 * resignation, turn timeout or qualifying disconnect removes one player and
 * play continues; the last player standing wins.
 */
@Injectable()
export class LudoModule implements GameModule<LudoState, LudoMove> {
  readonly gameId = 'ludo';
  readonly version = 1;
  readonly minPlayers = 2;
  readonly maxPlayers = 4;
  readonly supportsResignation = true;
  /** Ludo has no draw; one cannot be offered or agreed. */
  readonly supportsDraws = false;

  constructor(@Inject(LUDO_RNG) private readonly rng: LudoRng) {}

  createInitialState(playerUserIds: string[]): LudoState {
    const seats = SEATS_FOR_PLAYER_COUNT[playerUserIds.length];
    if (!seats || new Set(playerUserIds).size !== playerUserIds.length) {
      throw new Error('Ludo requires 2, 3 or 4 distinct players');
    }
    const first = this.rng.pickFirstPlayer(playerUserIds.length);
    if (!Number.isInteger(first) || first < 0 || first >= seats.length) {
      throw new Error('Invalid first player');
    }
    return {
      players: playerUserIds.map((userId, i) => ({
        userId,
        seat: seats[i],
        tokens: Array<number>(TOKENS_PER_PLAYER).fill(YARD),
        eliminated: false,
      })),
      currentIndex: first,
      phase: 'ROLL',
      dice: null,
      sixesInRow: 0,
      events: [],
      winnerUserId: null,
      isDraw: false,
    };
  }

  currentTurnUserId(state: LudoState): string | null {
    if (this.isFinished(state)) return null;
    return state.players[state.currentIndex].userId;
  }

  /** The tokens `player` may move with `dice`. */
  legalTokens(player: LudoPlayer, dice: number): number[] {
    const legal: number[] = [];
    player.tokens.forEach((progress, token) => {
      if (progress === YARD) {
        if (dice === 6) legal.push(token);
      } else if (progress + dice <= HOME_PROGRESS) {
        legal.push(token);
      }
    });
    return legal;
  }

  validateMove(
    state: LudoState,
    userId: string,
    move: unknown,
  ): MoveValidationResult {
    if (this.isFinished(state)) {
      return { valid: false, reason: 'This match has already ended' };
    }
    const player = state.players.find((p) => p.userId === userId);
    if (!player) {
      return {
        valid: false,
        reason: 'You are not a participant in this match',
      };
    }
    if (player.eliminated) {
      return {
        valid: false,
        reason: 'You have been eliminated from this match',
      };
    }
    if (this.currentTurnUserId(state) !== userId) {
      return { valid: false, reason: 'It is not your turn' };
    }
    if (typeof move !== 'object' || move === null) {
      return { valid: false, reason: 'Invalid move' };
    }
    const m = move as Record<string, unknown>;
    if (state.phase === 'ROLL') {
      return m.action === 'roll' && Object.keys(m).length === 1
        ? { valid: true }
        : { valid: false, reason: 'Roll the die first' };
    }
    if (
      m.action !== 'move' ||
      Object.keys(m).length !== 2 ||
      typeof m.token !== 'number' ||
      !Number.isInteger(m.token)
    ) {
      return { valid: false, reason: 'Choose a token to move' };
    }
    if (!this.legalTokens(player, state.dice!).includes(m.token)) {
      return {
        valid: false,
        reason: `That token cannot move ${state.dice}`,
      };
    }
    return { valid: true };
  }

  applyMove(state: LudoState, _userId: string, move: LudoMove): LudoState {
    if (move.action === 'move') {
      return this.playToken(state, move.token, false);
    }

    const player = state.players[state.currentIndex];
    const value = this.rng.rollDie();
    if (!Number.isInteger(value) || value < 1 || value > 6) {
      throw new Error('Invalid die roll');
    }
    let next: LudoState = this.log(
      { ...state, sixesInRow: value === 6 ? state.sixesInRow + 1 : 0 },
      { kind: 'ROLL', userId: player.userId, value },
    );

    if (next.sixesInRow >= MAX_SIXES_IN_A_ROW) {
      next = this.log(next, { kind: 'THIRD_SIX', userId: player.userId });
      return this.passTurn(next);
    }

    const legal = this.legalTokens(player, value);
    if (legal.length === 0) {
      next = this.log(next, { kind: 'NO_MOVE', userId: player.userId });
      // A 6 still earns another roll.
      return value === 6
        ? { ...next, phase: 'ROLL', dice: null }
        : this.passTurn(next);
    }

    next = { ...next, phase: 'MOVE', dice: value };
    // Tokens on the same square (or all in the yard) make the same move.
    const distinct = new Set(legal.map((t) => player.tokens[t]));
    return distinct.size === 1 ? this.playToken(next, legal[0], true) : next;
  }

  isFinished(state: LudoState): boolean {
    return state.winnerUserId !== null;
  }

  getResult(state: LudoState): GameResult | null {
    if (!this.isFinished(state)) return null;
    return { winnerUserId: state.winnerUserId, isDraw: false };
  }

  activePlayerIds(state: LudoState): string[] {
    return state.players.filter((p) => !p.eliminated).map((p) => p.userId);
  }

  /**
   * Removes `userId` from play: their tokens leave the board, and if it was
   * their turn the next player takes it. The last player standing wins.
   */
  eliminatePlayer(state: LudoState, userId: string): LudoState {
    const index = state.players.findIndex((p) => p.userId === userId);
    if (
      index < 0 ||
      state.players[index].eliminated ||
      this.isFinished(state)
    ) {
      return state;
    }
    const players = state.players.map((p, i) =>
      i === index
        ? {
            ...p,
            eliminated: true,
            tokens: Array<number>(TOKENS_PER_PLAYER).fill(YARD),
          }
        : p,
    );
    let next = this.log({ ...state, players }, { kind: 'ELIMINATED', userId });
    const remaining = players.filter((p) => !p.eliminated);
    if (remaining.length === 1) {
      return { ...next, winnerUserId: remaining[0].userId };
    }
    if (index === state.currentIndex) next = this.passTurn(next);
    return next;
  }

  viewStateFor(state: LudoState): LudoView {
    const current = this.currentTurnUserId(state);
    const legalTokens =
      current && state.phase === 'MOVE' && state.dice !== null
        ? this.legalTokens(state.players[state.currentIndex], state.dice)
        : [];
    return { ...state, currentTurnUserId: current, legalTokens };
  }

  serializeState(state: LudoState): Prisma.JsonValue {
    return state as unknown as Prisma.JsonValue;
  }

  deserializeState(json: Prisma.JsonValue): LudoState {
    return json as unknown as LudoState;
  }

  /** Moves `token` of the player on turn by `state.dice`. */
  private playToken(state: LudoState, token: number, auto: boolean): LudoState {
    const index = state.currentIndex;
    const mover = state.players[index];
    const dice = state.dice!;
    const from = mover.tokens[token];
    const to = from === YARD ? 0 : from + dice;

    const captured: LudoCapture[] = [];
    let players = state.players.map((p) => ({ ...p, tokens: [...p.tokens] }));
    players[index].tokens[token] = to;

    if (to <= LAST_TRACK_PROGRESS) {
      const square = trackSquare(mover.seat, to);
      if (!SAFE_SQUARES.includes(square)) {
        const there: LudoCapture[] = [];
        players.forEach((p, i) => {
          if (i === index || p.eliminated) return;
          p.tokens.forEach((progress, t) => {
            if (
              progress >= 0 &&
              progress <= LAST_TRACK_PROGRESS &&
              trackSquare(p.seat, progress) === square
            ) {
              there.push({ userId: p.userId, token: t });
            }
          });
        });
        // Only a single opponent token is captured (approved rule).
        if (there.length === 1) {
          captured.push(there[0]);
          players = players.map((p) =>
            p.userId === there[0].userId
              ? {
                  ...p,
                  tokens: p.tokens.map((v, t) =>
                    t === there[0].token ? YARD : v,
                  ),
                }
              : p,
          );
        }
      }
    }

    let next = this.log(
      { ...state, players },
      {
        kind: 'MOVE',
        userId: mover.userId,
        token,
        from,
        to,
        captured,
        auto,
      },
    );

    if (players[index].tokens.every((p) => p === HOME_PROGRESS)) {
      return { ...next, phase: 'ROLL', dice: null, winnerUserId: mover.userId };
    }

    const extraRoll = dice === 6 || captured.length > 0 || to === HOME_PROGRESS;
    if (extraRoll) {
      next = { ...next, phase: 'ROLL', dice: null };
      return next;
    }
    return this.passTurn(next);
  }

  /** Hands the turn to the next active player clockwise. */
  private passTurn(state: LudoState): LudoState {
    const n = state.players.length;
    let i = state.currentIndex;
    for (let step = 0; step < n; step++) {
      i = (i + 1) % n;
      if (!state.players[i].eliminated) break;
    }
    return {
      ...state,
      currentIndex: i,
      phase: 'ROLL',
      dice: null,
      sixesInRow: 0,
    };
  }

  private log(state: LudoState, event: LudoEvent): LudoState {
    return {
      ...state,
      events: [...state.events, event].slice(-EVENT_LOG_SIZE),
    };
  }
}
