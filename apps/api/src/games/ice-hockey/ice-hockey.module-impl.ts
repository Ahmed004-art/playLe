import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  GameModule,
  GameResult,
  MoveValidationResult,
} from '../contracts/game-module.interface.js';
import { alternatingAttemptsOutcome } from '../shared/alternating-attempts.js';
import {
  ATTACKS_PER_PERIOD,
  GOALIE_POSITIONS,
  LANES,
  MAX_OVERTIME_PAIRS,
  PERIODS,
  REGULATION_ATTACKS_EACH,
  coveredLanes,
  type IceHockeyAttack,
  type IceHockeyMove,
  type IceHockeyState,
  type IceHockeyView,
} from './ice-hockey.types.js';

const RULES = {
  regulationEach: REGULATION_ATTACKS_EACH,
  maxExtraPairs: MAX_OVERTIME_PAIRS,
};

/**
 * Ice Hockey (ADR-028): a turn-based attack/defend duel on the existing
 * one-player-at-a-time pipeline. Each attack is two turns: the defender
 * positions the goalie first, secretly, then the attacker shoots; the shot
 * resolves the attack. The goalie's position is hidden by `viewStateFor`
 * (the platform support added for Penalty Shootout, ADR-027). Attackers
 * alternate; `playerOrder[0]` attacks first. Fully deterministic.
 */
@Injectable()
export class IceHockeyModule implements GameModule<
  IceHockeyState,
  IceHockeyMove
> {
  readonly gameId = 'ice_hockey';
  readonly version = 1;
  readonly minPlayers = 2;
  readonly maxPlayers = 2;
  readonly supportsResignation = true;
  /** A draw is reached only by the rules; it cannot be offered or agreed. */
  readonly supportsDraws = false;

  createInitialState(playerUserIds: string[]): IceHockeyState {
    if (playerUserIds.length !== 2) {
      throw new Error('Ice Hockey requires exactly 2 players');
    }
    return {
      playerOrder: [playerUserIds[0], playerUserIds[1]],
      attacks: [],
      pendingGoalie: null,
      goals: [0, 0],
      winnerUserId: null,
      isDraw: false,
    };
  }

  attackerFor(state: IceHockeyState): string {
    return state.playerOrder[state.attacks.length % 2];
  }

  defenderFor(state: IceHockeyState): string {
    return state.playerOrder[(state.attacks.length + 1) % 2];
  }

  /** 1-based period of the `index`-th attack (0-based); 4 is overtime. */
  periodOf(index: number): number {
    return Math.min(Math.floor(index / ATTACKS_PER_PERIOD) + 1, PERIODS + 1);
  }

  currentTurnUserId(state: IceHockeyState): string | null {
    if (this.isFinished(state)) return null;
    return state.pendingGoalie === null
      ? this.defenderFor(state)
      : this.attackerFor(state);
  }

  validateMove(
    state: IceHockeyState,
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
    if (state.pendingGoalie === null) {
      return this.isChoice(move, 'goalie', GOALIE_POSITIONS)
        ? { valid: true }
        : {
            valid: false,
            reason: `You are defending: choose a goalie position from 1 to ${GOALIE_POSITIONS}`,
          };
    }
    return this.isChoice(move, 'lane', LANES)
      ? { valid: true }
      : {
          valid: false,
          reason: `You are attacking: choose a lane from 1 to ${LANES}`,
        };
  }

  applyMove(
    state: IceHockeyState,
    _userId: string,
    move: IceHockeyMove,
  ): IceHockeyState {
    // The defender's turn: record the hidden goalie position.
    if (state.pendingGoalie === null) {
      return { ...state, pendingGoalie: (move as { goalie: number }).goalie };
    }

    // The attacker's turn: resolve the attack.
    const lane = (move as { lane: number }).lane;
    const attackerUserId = this.attackerFor(state);
    const attack: IceHockeyAttack = {
      number: state.attacks.length + 1,
      period: this.periodOf(state.attacks.length),
      attackerUserId,
      defenderUserId: this.defenderFor(state),
      lane,
      goalie: state.pendingGoalie,
      scored: !coveredLanes(state.pendingGoalie).includes(lane),
    };
    const attacks = [...state.attacks, attack];
    const goals: [number, number] = [state.goals[0], state.goals[1]];
    if (attack.scored) goals[state.playerOrder.indexOf(attackerUserId)] += 1;

    return {
      ...state,
      attacks,
      goals,
      pendingGoalie: null,
      ...alternatingAttemptsOutcome(
        RULES,
        state.playerOrder,
        attacks.length,
        goals,
      ),
    };
  }

  isFinished(state: IceHockeyState): boolean {
    return state.winnerUserId !== null || state.isDraw;
  }

  getResult(state: IceHockeyState): GameResult | null {
    if (!this.isFinished(state)) return null;
    return { winnerUserId: state.winnerUserId, isDraw: state.isDraw };
  }

  /**
   * The defender's pending goalie position is shown only to that defender;
   * the attacker and the room (`null`) only learn that it was chosen.
   * Resolved attacks show both choices to everyone.
   */
  viewStateFor(
    state: IceHockeyState,
    viewerUserId: string | null,
  ): IceHockeyView {
    const { pendingGoalie, ...rest } = state;
    const finished = this.isFinished(state);
    const defenderUserId = finished ? null : this.defenderFor(state);
    const index = finished
      ? Math.max(state.attacks.length - 1, 0)
      : state.attacks.length;
    const period = this.periodOf(index);
    return {
      ...rest,
      attackerUserId: finished ? null : this.attackerFor(state),
      defenderUserId,
      defenderHasChosen: pendingGoalie !== null,
      period,
      inOvertime: period > PERIODS,
      ...(pendingGoalie !== null && viewerUserId === defenderUserId
        ? { pendingGoalie }
        : {}),
    };
  }

  serializeState(state: IceHockeyState): Prisma.JsonValue {
    return state as unknown as Prisma.JsonValue;
  }

  deserializeState(json: Prisma.JsonValue): IceHockeyState {
    return json as unknown as IceHockeyState;
  }

  /** `{ [key]: n }` with nothing else, `n` an integer from 1 to `max`. */
  private isChoice(move: unknown, key: string, max: number): boolean {
    if (typeof move !== 'object' || move === null) return false;
    if (Object.keys(move).length !== 1) return false;
    const value = (move as Record<string, unknown>)[key];
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= max
    );
  }
}
