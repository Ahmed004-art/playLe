import { describe, expect, it } from 'vitest';
import { GameRegistry } from '../game-registry.service.js';
import { alternatingAttemptsOutcome } from '../shared/alternating-attempts.js';
import { IceHockeyModule } from './ice-hockey.module-impl.js';
import type { IceHockeyState } from './ice-hockey.types.js';

const A = 'user-a';
const B = 'user-b';
const game = new IceHockeyModule();

/** One attack: the defender positions the goalie, then the attacker shoots. */
function attack(
  state: IceHockeyState,
  lane: number,
  goalie: number,
): IceHockeyState {
  const defender = game.currentTurnUserId(state)!;
  expect(game.validateMove(state, defender, { goalie }).valid).toBe(true);
  const positioned = game.applyMove(state, defender, { goalie });
  const attacker = game.currentTurnUserId(positioned)!;
  expect(game.validateMove(positioned, attacker, { lane }).valid).toBe(true);
  return game.applyMove(positioned, attacker, { lane });
}

/** Lane 5 against goalie 1 (lanes 1-2) is a goal; lane 1 is a save. */
function play(outcomes: boolean[]): IceHockeyState {
  let state = game.createInitialState([A, B]);
  for (const scored of outcomes) state = attack(state, scored ? 5 : 1, 1);
  return state;
}

describe('IceHockeyModule', () => {
  it('starts level with A attacking and B, defending, choosing first', () => {
    const state = game.createInitialState([A, B]);
    expect(game.attackerFor(state)).toBe(A);
    expect(game.currentTurnUserId(state)).toBe(B);
    expect(game.getResult(state)).toBeNull();
  });

  it('accepts only the right choice for the role on turn', () => {
    const state = game.createInitialState([A, B]);
    expect(game.validateMove(state, A, { goalie: 1 }).reason).toBe(
      'It is not your turn',
    );
    for (const bad of [
      { lane: 3 },
      { goalie: 0 },
      { goalie: 5 },
      { goalie: 2.5 },
      { goalie: '2' },
      { goalie: 2, lane: 1 },
      null,
    ]) {
      expect(game.validateMove(state, B, bad).valid).toBe(false);
    }
    const positioned = game.applyMove(state, B, { goalie: 2 });
    for (const bad of [
      { goalie: 2 },
      { lane: 0 },
      { lane: 6 },
      { lane: 1.5 },
    ]) {
      expect(game.validateMove(positioned, A, bad).valid).toBe(false);
    }
    expect(game.validateMove(positioned, A, { lane: 5 }).valid).toBe(true);
  });

  it('saves exactly the two lanes the goalie covers', () => {
    for (let goalie = 1; goalie <= 4; goalie++) {
      for (let lane = 1; lane <= 5; lane++) {
        const state = attack(game.createInitialState([A, B]), lane, goalie);
        const saved = lane === goalie || lane === goalie + 1;
        expect(state.attacks[0].scored).toBe(!saved);
        expect(state.goals).toEqual([saved ? 0 : 1, 0]);
      }
    }
  });

  it('alternates attackers and numbers periods of four attacks', () => {
    const state = play(Array<boolean>(9).fill(false));
    expect(state.attacks.map((a) => a.attackerUserId)).toEqual([
      A,
      B,
      A,
      B,
      A,
      B,
      A,
      B,
      A,
    ]);
    expect(state.attacks.map((a) => a.period)).toEqual([
      1, 1, 1, 1, 2, 2, 2, 2, 3,
    ]);
  });

  it('ends as soon as one side cannot be caught', () => {
    // A scores 4 of 4, B none of 3: B has 3 attacks left and trails by 4.
    const early = play([true, false, true, false, true, false, true]);
    expect(game.getResult(early)).toEqual({ winnerUserId: A, isDraw: false });
    expect(early.attacks).toHaveLength(7);
    // 3-0 after 6 attacks: B could still level with its 3 attacks left.
    expect(game.isFinished(play([true, false, true, false, true, false]))).toBe(
      false,
    );
  });

  it('goes to overtime when level after three periods, decided after a pair', () => {
    const level = play(Array<boolean>(12).fill(true));
    expect(game.isFinished(level)).toBe(false);
    expect(game.viewStateFor(level, null)).toMatchObject({
      period: 4,
      inOvertime: true,
    });
    const afterA = attack(level, 5, 1);
    expect(game.isFinished(afterA)).toBe(false);
    const afterB = attack(afterA, 1, 1);
    expect(game.getResult(afterB)).toEqual({ winnerUserId: A, isDraw: false });
    expect(afterB.attacks.at(-1)!.period).toBe(4);
  });

  it('is a draw after three level overtime pairs', () => {
    expect(game.getResult(play(Array<boolean>(18).fill(true)))).toEqual({
      winnerUserId: null,
      isDraw: true,
    });
    expect(game.isFinished(play(Array<boolean>(17).fill(true)))).toBe(false);
  });

  it('refuses moves once finished', () => {
    const done = play([true, false, true, false, true, false, true]);
    expect(game.validateMove(done, B, { goalie: 1 }).reason).toBe(
      'This match has already ended',
    );
  });

  describe('hidden goalie position', () => {
    const positioned = game.applyMove(game.createInitialState([A, B]), B, {
      goalie: 3,
    });

    it('is shown only to the defender', () => {
      expect(game.viewStateFor(positioned, B)).toMatchObject({
        defenderUserId: B,
        attackerUserId: A,
        defenderHasChosen: true,
        pendingGoalie: 3,
        period: 1,
      });
      for (const viewer of [A, null, 'stranger']) {
        const view = game.viewStateFor(positioned, viewer);
        expect(view.defenderHasChosen).toBe(true);
        expect(view).not.toHaveProperty('pendingGoalie');
      }
    });

    it('is shown to everyone once the attack is resolved', () => {
      const resolved = game.applyMove(positioned, A, { lane: 1 });
      expect(game.viewStateFor(resolved, null).attacks[0]).toMatchObject({
        lane: 1,
        goalie: 3,
        scored: true,
      });
    });

    it('goes through the registry', () => {
      const registry = new GameRegistry([game]);
      const view = registry.viewState(
        'ice_hockey',
        game.serializeState(positioned),
        A,
      );
      expect(view).not.toHaveProperty('pendingGoalie');
    });
  });
});

describe('alternatingAttemptsOutcome (shared with Penalty Shootout)', () => {
  const rules = { regulationEach: 2, maxExtraPairs: 1 };
  const order: [string, string] = [A, B];

  it('decides regulation early, extra pairs only after a full pair, then draws', () => {
    expect(alternatingAttemptsOutcome(rules, order, 3, [2, 0])).toEqual({
      winnerUserId: A,
      isDraw: false,
    });
    expect(
      alternatingAttemptsOutcome(rules, order, 2, [1, 0]).winnerUserId,
    ).toBeNull();
    expect(
      alternatingAttemptsOutcome(rules, order, 5, [3, 2]).winnerUserId,
    ).toBeNull();
    expect(
      alternatingAttemptsOutcome(rules, order, 6, [3, 2]).winnerUserId,
    ).toBe(A);
    expect(alternatingAttemptsOutcome(rules, order, 6, [3, 3]).isDraw).toBe(
      true,
    );
  });
});
