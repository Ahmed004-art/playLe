import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  GameModule,
  GameResult,
  MoveValidationResult,
} from '../contracts/game-module.interface.js';
import {
  DIRECTIONS,
  MAX_SUDDEN_DEATH_PAIRS,
  REGULATION_KICKS_EACH,
  type Direction,
  type PenaltyKick,
  type PenaltyShootoutMove,
  type PenaltyShootoutState,
  type PenaltyShootoutView,
} from './penalty-shootout.types.js';

const REGULATION_KICKS = REGULATION_KICKS_EACH * 2;
const MAX_KICKS = REGULATION_KICKS + MAX_SUDDEN_DEATH_PAIRS * 2;

/**
 * Penalty Shootout (ADR-027). Each kick takes two turns on the existing
 * one-player-at-a-time pipeline: the goalkeeper chooses first, secretly, then
 * the kicker; the second turn resolves the kick. The goalkeeper's choice is
 * hidden by `viewStateFor`, so the kicker never sees it before choosing.
 * Roles swap every kick; `playerOrder[0]` (the challenger, or the first
 * player matched) kicks first. Fully deterministic: no randomness.
 */
@Injectable()
export class PenaltyShootoutModule implements GameModule<
  PenaltyShootoutState,
  PenaltyShootoutMove
> {
  readonly gameId = 'penalty_shootout';
  readonly version = 1;
  readonly minPlayers = 2;
  readonly maxPlayers = 2;
  readonly supportsResignation = true;
  /** A draw is reached only by the rules; it cannot be offered or agreed. */
  readonly supportsDraws = false;

  createInitialState(playerUserIds: string[]): PenaltyShootoutState {
    if (playerUserIds.length !== 2) {
      throw new Error('Penalty Shootout requires exactly 2 players');
    }
    return {
      playerOrder: [playerUserIds[0], playerUserIds[1]],
      kicks: [],
      pendingDive: null,
      goals: [0, 0],
      winnerUserId: null,
      isDraw: false,
    };
  }

  /** The kicker of the kick in progress: players alternate, seat 0 first. */
  kickerFor(state: PenaltyShootoutState): string {
    return state.playerOrder[state.kicks.length % 2];
  }

  keeperFor(state: PenaltyShootoutState): string {
    return state.playerOrder[(state.kicks.length + 1) % 2];
  }

  currentTurnUserId(state: PenaltyShootoutState): string | null {
    if (this.isFinished(state)) return null;
    return state.pendingDive === null
      ? this.keeperFor(state)
      : this.kickerFor(state);
  }

  validateMove(
    state: PenaltyShootoutState,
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
    if (!this.isMove(move)) {
      return {
        valid: false,
        reason: 'Choose a direction: LEFT, CENTER or RIGHT',
      };
    }
    return { valid: true };
  }

  applyMove(
    state: PenaltyShootoutState,
    userId: string,
    move: PenaltyShootoutMove,
  ): PenaltyShootoutState {
    // The goalkeeper's turn: record the hidden dive and hand over.
    if (state.pendingDive === null) {
      return { ...state, pendingDive: move.direction };
    }

    // The kicker's turn: resolve the kick.
    const kickerUserId = this.kickerFor(state);
    const kick: PenaltyKick = {
      number: state.kicks.length + 1,
      kickerUserId,
      keeperUserId: this.keeperFor(state),
      shot: move.direction,
      dive: state.pendingDive,
      scored: move.direction !== state.pendingDive,
    };
    const kicks = [...state.kicks, kick];
    const goals: [number, number] = [state.goals[0], state.goals[1]];
    if (kick.scored) goals[state.playerOrder.indexOf(kickerUserId)] += 1;

    return {
      ...state,
      kicks,
      goals,
      pendingDive: null,
      ...this.outcome(state.playerOrder, kicks.length, goals),
    };
  }

  /** Whether the shootout is decided after `kicksTaken` kicks. */
  private outcome(
    playerOrder: [string, string],
    kicksTaken: number,
    goals: [number, number],
  ): { winnerUserId: string | null; isDraw: boolean } {
    if (kicksTaken <= REGULATION_KICKS) {
      // A side wins once the other cannot catch up with its kicks left.
      const takenBy = [Math.ceil(kicksTaken / 2), Math.floor(kicksTaken / 2)];
      const left = takenBy.map((taken) => REGULATION_KICKS_EACH - taken);
      if (goals[0] > goals[1] + left[1]) {
        return { winnerUserId: playerOrder[0], isDraw: false };
      }
      if (goals[1] > goals[0] + left[0]) {
        return { winnerUserId: playerOrder[1], isDraw: false };
      }
      return { winnerUserId: null, isDraw: false };
    }

    // Sudden death: decided only once a pair is complete.
    if (kicksTaken % 2 !== 0) return { winnerUserId: null, isDraw: false };
    if (goals[0] !== goals[1]) {
      return {
        winnerUserId: goals[0] > goals[1] ? playerOrder[0] : playerOrder[1],
        isDraw: false,
      };
    }
    return { winnerUserId: null, isDraw: kicksTaken >= MAX_KICKS };
  }

  isFinished(state: PenaltyShootoutState): boolean {
    return state.winnerUserId !== null || state.isDraw;
  }

  getResult(state: PenaltyShootoutState): GameResult | null {
    if (!this.isFinished(state)) return null;
    return { winnerUserId: state.winnerUserId, isDraw: state.isDraw };
  }

  /**
   * What `viewerUserId` may see. The goalkeeper's pending choice is shown
   * only to that goalkeeper; the kicker and the room (`null`) only learn
   * that it was made. Resolved kicks show both choices to everyone.
   */
  viewStateFor(
    state: PenaltyShootoutState,
    viewerUserId: string | null,
  ): PenaltyShootoutView {
    const { pendingDive, ...rest } = state;
    const finished = this.isFinished(state);
    const keeperUserId = finished ? null : this.keeperFor(state);
    return {
      ...rest,
      kickerUserId: finished ? null : this.kickerFor(state),
      keeperUserId,
      keeperHasChosen: pendingDive !== null,
      ...(pendingDive !== null && viewerUserId === keeperUserId
        ? { pendingDive }
        : {}),
    };
  }

  serializeState(state: PenaltyShootoutState): Prisma.JsonValue {
    return state as unknown as Prisma.JsonValue;
  }

  deserializeState(json: Prisma.JsonValue): PenaltyShootoutState {
    return json as unknown as PenaltyShootoutState;
  }

  private isMove(move: unknown): move is PenaltyShootoutMove {
    return (
      typeof move === 'object' &&
      move !== null &&
      Object.keys(move).length === 1 &&
      DIRECTIONS.includes(
        (move as { direction?: unknown }).direction as Direction,
      )
    );
  }
}
