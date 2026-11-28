import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  GameModule,
  GameResult,
  MoveValidationResult,
} from '../contracts/game-module.interface.js';
import { alternatingAttemptsOutcome } from '../shared/alternating-attempts.js';
import {
  CUPS,
  MAX_SUDDEN_DEATH_PAIRS,
  REGULATION_ROUNDS_EACH,
  type FindTheMarbleMove,
  type FindTheMarbleState,
  type FindTheMarbleView,
  type MarbleRound,
} from './find-the-marble.types.js';

const RULES = {
  regulationEach: REGULATION_ROUNDS_EACH,
  maxExtraPairs: MAX_SUDDEN_DEATH_PAIRS,
};

/**
 * Find the Marble (ADR-029): a shell game on the existing one-player-at-a-time
 * pipeline. Each round is two turns: the hider hides the marble first,
 * secretly; then the seeker guesses, and the guess resolves the round. The
 * hidden cup is withheld by `viewStateFor` (ADR-027). Seekers alternate;
 * `playerOrder[0]` seeks first. Scoring is the shared alternating-attempts
 * helper. Fully deterministic.
 */
@Injectable()
export class FindTheMarbleModule implements GameModule<
  FindTheMarbleState,
  FindTheMarbleMove
> {
  readonly gameId = 'find_the_marble';
  readonly version = 1;
  readonly minPlayers = 2;
  readonly maxPlayers = 2;
  readonly supportsResignation = true;
  /** A draw is reached only by the rules; it cannot be offered or agreed. */
  readonly supportsDraws = false;

  createInitialState(playerUserIds: string[]): FindTheMarbleState {
    if (playerUserIds.length !== 2) {
      throw new Error('Find the Marble requires exactly 2 players');
    }
    return {
      playerOrder: [playerUserIds[0], playerUserIds[1]],
      rounds: [],
      pendingCup: null,
      points: [0, 0],
      winnerUserId: null,
      isDraw: false,
    };
  }

  seekerFor(state: FindTheMarbleState): string {
    return state.playerOrder[state.rounds.length % 2];
  }

  hiderFor(state: FindTheMarbleState): string {
    return state.playerOrder[(state.rounds.length + 1) % 2];
  }

  currentTurnUserId(state: FindTheMarbleState): string | null {
    if (this.isFinished(state)) return null;
    return state.pendingCup === null
      ? this.hiderFor(state)
      : this.seekerFor(state);
  }

  validateMove(
    state: FindTheMarbleState,
    userId: string,
    move: unknown,
  ): MoveValidationResult {
    if (this.isFinished(state)) {
      return { valid: false, reason: 'This match has already ended' };
    }
    if (!state.playerOrder.includes(userId)) {
      return {
        valid: false,
        reason: 'You are not a participant in this match',
      };
    }
    if (this.currentTurnUserId(state) !== userId) {
      return { valid: false, reason: 'It is not your turn' };
    }
    if (state.pendingCup === null) {
      return this.isChoice(move, 'hide')
        ? { valid: true }
        : {
            valid: false,
            reason: `You are hiding: choose a cup from 1 to ${CUPS}`,
          };
    }
    return this.isChoice(move, 'guess')
      ? { valid: true }
      : {
          valid: false,
          reason: `You are seeking: guess a cup from 1 to ${CUPS}`,
        };
  }

  applyMove(
    state: FindTheMarbleState,
    _userId: string,
    move: FindTheMarbleMove,
  ): FindTheMarbleState {
    // The hider's turn: record the hidden cup.
    if (state.pendingCup === null) {
      return { ...state, pendingCup: (move as { hide: number }).hide };
    }

    // The seeker's turn: resolve the round.
    const guessedCup = (move as { guess: number }).guess;
    const seekerUserId = this.seekerFor(state);
    const round: MarbleRound = {
      number: state.rounds.length + 1,
      seekerUserId,
      hiderUserId: this.hiderFor(state),
      hiddenCup: state.pendingCup,
      guessedCup,
      found: guessedCup === state.pendingCup,
    };
    const rounds = [...state.rounds, round];
    const points: [number, number] = [state.points[0], state.points[1]];
    if (round.found) points[state.playerOrder.indexOf(seekerUserId)] += 1;

    return {
      ...state,
      rounds,
      points,
      pendingCup: null,
      ...alternatingAttemptsOutcome(
        RULES,
        state.playerOrder,
        rounds.length,
        points,
      ),
    };
  }

  isFinished(state: FindTheMarbleState): boolean {
    return state.winnerUserId !== null || state.isDraw;
  }

  getResult(state: FindTheMarbleState): GameResult | null {
    if (!this.isFinished(state)) return null;
    return { winnerUserId: state.winnerUserId, isDraw: state.isDraw };
  }

  /**
   * The hidden cup is shown only to the hider who chose it; the seeker and
   * the room (`null`) only learn that the marble has been hidden. Resolved
   * rounds show both choices to everyone.
   */
  viewStateFor(
    state: FindTheMarbleState,
    viewerUserId: string | null,
  ): FindTheMarbleView {
    const { pendingCup, ...rest } = state;
    const finished = this.isFinished(state);
    const hiderUserId = finished ? null : this.hiderFor(state);
    const roundNumber = finished
      ? Math.max(state.rounds.length, 1)
      : state.rounds.length + 1;
    return {
      ...rest,
      seekerUserId: finished ? null : this.seekerFor(state),
      hiderUserId,
      hiderHasChosen: pendingCup !== null,
      roundNumber,
      inSuddenDeath: roundNumber > REGULATION_ROUNDS_EACH * 2,
      ...(pendingCup !== null && viewerUserId === hiderUserId
        ? { pendingCup }
        : {}),
    };
  }

  serializeState(state: FindTheMarbleState): Prisma.JsonValue {
    return state as unknown as Prisma.JsonValue;
  }

  deserializeState(json: Prisma.JsonValue): FindTheMarbleState {
    return json as unknown as FindTheMarbleState;
  }

  /** `{ [key]: n }` with nothing else, `n` an integer from 1 to `CUPS`. */
  private isChoice(move: unknown, key: 'hide' | 'guess'): boolean {
    if (typeof move !== 'object' || move === null) return false;
    if (Object.keys(move).length !== 1) return false;
    const value = (move as Record<string, unknown>)[key];
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= CUPS
    );
  }
}
