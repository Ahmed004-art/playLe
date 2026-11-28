import { describe, expect, it } from 'vitest';
import { GameRegistry } from '../game-registry.service.js';
import { TicTacToeModule } from '../tic-tac-toe/tic-tac-toe.module-impl.js';
import { PenaltyShootoutModule } from './penalty-shootout.module-impl.js';
import type {
  Direction,
  PenaltyShootoutState,
} from './penalty-shootout.types.js';

const A = 'user-a';
const B = 'user-b';
const game = new PenaltyShootoutModule();

/** Plays one kick: the keeper dives, then the kicker shoots. */
function kick(
  state: PenaltyShootoutState,
  shot: Direction,
  dive: Direction,
): PenaltyShootoutState {
  const keeper = game.currentTurnUserId(state)!;
  expect(game.validateMove(state, keeper, { direction: dive }).valid).toBe(
    true,
  );
  const dived = game.applyMove(state, keeper, { direction: dive });
  const kicker = game.currentTurnUserId(dived)!;
  expect(game.validateMove(dived, kicker, { direction: shot }).valid).toBe(
    true,
  );
  return game.applyMove(dived, kicker, { direction: shot });
}

const GOAL: [Direction, Direction] = ['LEFT', 'RIGHT'];
const SAVE: [Direction, Direction] = ['CENTER', 'CENTER'];

/** Plays kicks from a list of outcomes, alternating A then B. */
function play(outcomes: boolean[]): PenaltyShootoutState {
  let state = game.createInitialState([A, B]);
  for (const scored of outcomes) {
    state = kick(state, ...(scored ? GOAL : SAVE));
  }
  return state;
}

describe('PenaltyShootoutModule', () => {
  it('starts level with A kicking and B choosing first, in goal', () => {
    const state = game.createInitialState([A, B]);

    expect(state.goals).toEqual([0, 0]);
    expect(game.kickerFor(state)).toBe(A);
    expect(game.keeperFor(state)).toBe(B);
    expect(game.currentTurnUserId(state)).toBe(B);
    expect(game.isFinished(state)).toBe(false);
    expect(game.getResult(state)).toBeNull();
  });

  it('refuses anything but the player whose turn it is and a known direction', () => {
    const state = game.createInitialState([A, B]);

    expect(game.validateMove(state, A, { direction: 'LEFT' })).toEqual({
      valid: false,
      reason: 'It is not your turn',
    });
    expect(
      game.validateMove(state, 'stranger', { direction: 'LEFT' }).valid,
    ).toBe(false);
    for (const bad of [
      null,
      {},
      { direction: 'UP' },
      { direction: 'left' },
      { direction: 'LEFT', extra: 1 },
      'LEFT',
    ]) {
      expect(game.validateMove(state, B, bad).valid).toBe(false);
    }
  });

  it('a goal unless the keeper picks the shot direction; roles swap every kick', () => {
    let state = game.createInitialState([A, B]);
    state = kick(state, 'LEFT', 'RIGHT');
    expect(state.kicks[0]).toEqual({
      number: 1,
      kickerUserId: A,
      keeperUserId: B,
      shot: 'LEFT',
      dive: 'RIGHT',
      scored: true,
    });
    expect(state.goals).toEqual([1, 0]);

    expect(game.kickerFor(state)).toBe(B);
    expect(game.currentTurnUserId(state)).toBe(A);
    state = kick(state, 'CENTER', 'CENTER');
    expect(state.kicks[1].scored).toBe(false);
    expect(state.goals).toEqual([1, 0]);
    expect(state.pendingDive).toBeNull();
  });

  it('ends as soon as one side cannot be caught in the regulation five each', () => {
    // A scores 3, B misses 3: after 6 kicks B has 2 left and trails by 3.
    const state = play([true, false, true, false, true, false]);

    expect(state.kicks).toHaveLength(6);
    expect(game.isFinished(state)).toBe(true);
    expect(game.getResult(state)).toEqual({ winnerUserId: A, isDraw: false });
    expect(game.currentTurnUserId(state)).toBeNull();
  });

  it('does not end while the trailing side can still draw level', () => {
    // A 3-0 after 5 kicks: B has 3 kicks left and could still reach 3.
    const state = play([true, false, true, false, true]);
    expect(game.isFinished(state)).toBe(false);
  });

  it('lets the second kicker win in regulation too', () => {
    // A misses everything, B scores: after 6 kicks A trails 0-3 with 2 left.
    expect(game.isFinished(play([false, true, false, true, false]))).toBe(
      false,
    );
    const state = play([false, true, false, true, false, true]);
    expect(game.getResult(state)).toEqual({ winnerUserId: B, isDraw: false });
  });

  it('goes to sudden death when level after five each, decided after a pair', () => {
    const level = play(Array(10).fill(true));
    expect(level.goals).toEqual([5, 5]);
    expect(game.isFinished(level)).toBe(false);

    // A scores the first sudden-death kick: not decided until B has kicked.
    const afterA = kick(level, ...GOAL);
    expect(game.isFinished(afterA)).toBe(false);
    const afterB = kick(afterA, ...SAVE);
    expect(game.getResult(afterB)).toEqual({ winnerUserId: A, isDraw: false });
    expect(afterB.kicks).toHaveLength(12);
  });

  it('is a draw after five level sudden-death pairs', () => {
    const state = play(Array(20).fill(true));
    expect(state.kicks).toHaveLength(20);
    expect(game.getResult(state)).toEqual({ winnerUserId: null, isDraw: true });

    const short = play(Array(19).fill(true));
    expect(game.isFinished(short)).toBe(false);
  });

  it('refuses a move once the match has ended', () => {
    const state = play([true, false, true, false, true, false]);
    expect(game.validateMove(state, B, { direction: 'LEFT' })).toEqual({
      valid: false,
      reason: 'This match has already ended',
    });
  });

  describe('hidden choice', () => {
    const dived = game.applyMove(game.createInitialState([A, B]), B, {
      direction: 'RIGHT',
    });

    it('the keeper sees their own dive', () => {
      expect(game.viewStateFor(dived, B)).toMatchObject({
        keeperUserId: B,
        kickerUserId: A,
        keeperHasChosen: true,
        pendingDive: 'RIGHT',
      });
    });

    it('the kicker and the room only learn that a choice was made', () => {
      for (const viewer of [A, null, 'stranger']) {
        const view = game.viewStateFor(dived, viewer);
        expect(view.keeperHasChosen).toBe(true);
        expect(view).not.toHaveProperty('pendingDive');
        expect(JSON.stringify(view)).not.toContain('RIGHT');
      }
    });

    it('both choices are shown to everyone once the kick is resolved', () => {
      const resolved = game.applyMove(dived, A, { direction: 'LEFT' });
      expect(game.viewStateFor(resolved, null).kicks[0]).toMatchObject({
        shot: 'LEFT',
        dive: 'RIGHT',
      });
    });

    it('the registry applies the view; other games are shown as stored', () => {
      const registry = new GameRegistry([game, new TicTacToeModule()]);
      const stored = game.serializeState(dived);
      expect(
        JSON.stringify(registry.viewState('penalty_shootout', stored, A)),
      ).not.toContain('RIGHT');
      const ttt = { board: [null], playerOrder: [A, B], moveCount: 0 };
      expect(registry.viewState('tic_tac_toe', ttt, A)).toBe(ttt);
    });
  });
});
