import { describe, expect, it } from 'vitest';
import { GameRegistry } from '../game-registry.service.js';
import { FindTheMarbleModule } from './find-the-marble.module-impl.js';
import type { FindTheMarbleState } from './find-the-marble.types.js';

const A = 'user-a';
const B = 'user-b';
const game = new FindTheMarbleModule();

/** One round: the hider hides, then the seeker guesses. */
function round(
  state: FindTheMarbleState,
  hide: number,
  guess: number,
): FindTheMarbleState {
  const hider = game.currentTurnUserId(state)!;
  expect(game.validateMove(state, hider, { hide }).valid).toBe(true);
  const hidden = game.applyMove(state, hider, { hide });
  const seeker = game.currentTurnUserId(hidden)!;
  expect(game.validateMove(hidden, seeker, { guess }).valid).toBe(true);
  return game.applyMove(hidden, seeker, { guess });
}

/** `true` = the seeker finds the marble (cup 1 under, guess 1), else misses. */
function play(outcomes: boolean[]): FindTheMarbleState {
  let state = game.createInitialState([A, B]);
  for (const found of outcomes) state = round(state, 1, found ? 1 : 2);
  return state;
}

describe('FindTheMarbleModule', () => {
  it('starts level with A seeking and B, hiding, choosing first', () => {
    const state = game.createInitialState([A, B]);
    expect(game.seekerFor(state)).toBe(A);
    expect(game.hiderFor(state)).toBe(B);
    expect(game.currentTurnUserId(state)).toBe(B);
    expect(game.getResult(state)).toBeNull();
    expect(() => game.createInitialState([A])).toThrow();
  });

  it('accepts only the right choice for the role on turn', () => {
    const state = game.createInitialState([A, B]);
    expect(game.validateMove(state, A, { hide: 1 }).reason).toBe(
      'It is not your turn',
    );
    expect(game.validateMove(state, 'stranger', { hide: 1 }).reason).toBe(
      'You are not a participant in this match',
    );
    for (const bad of [
      { guess: 1 },
      { hide: 0 },
      { hide: 4 },
      { hide: 1.5 },
      { hide: '2' },
      { hide: 2, guess: 1 },
      {},
      null,
      'cup 1',
    ]) {
      expect(game.validateMove(state, B, bad).valid).toBe(false);
    }
    const hidden = game.applyMove(state, B, { hide: 2 });
    expect(game.validateMove(hidden, B, { hide: 3 }).reason).toBe(
      'It is not your turn',
    );
    for (const bad of [
      { hide: 2 },
      { guess: 0 },
      { guess: 4 },
      { guess: -1 },
    ]) {
      expect(game.validateMove(hidden, A, bad).valid).toBe(false);
    }
    for (const cup of [1, 2, 3]) {
      expect(game.validateMove(hidden, A, { guess: cup }).valid).toBe(true);
    }
  });

  it('scores 1 point exactly when the seeker picks the hidden cup', () => {
    for (let hide = 1; hide <= 3; hide++) {
      for (let guess = 1; guess <= 3; guess++) {
        const state = round(game.createInitialState([A, B]), hide, guess);
        expect(state.rounds[0]).toEqual({
          number: 1,
          seekerUserId: A,
          hiderUserId: B,
          hiddenCup: hide,
          guessedCup: guess,
          found: hide === guess,
        });
        expect(state.points).toEqual([hide === guess ? 1 : 0, 0]);
        expect(state.pendingCup).toBeNull();
      }
    }
  });

  it('swaps roles every round', () => {
    const state = play(Array<boolean>(5).fill(false));
    expect(state.rounds.map((r) => r.seekerUserId)).toEqual([A, B, A, B, A]);
    expect(state.rounds.map((r) => r.hiderUserId)).toEqual([B, A, B, A, B]);
    expect(game.seekerFor(state)).toBe(B);
  });

  it('ends as soon as one side cannot be caught', () => {
    // A finds 4 of 4; B finds none of 3 and has 3 rounds left: out of reach.
    const early = play([true, false, true, false, true, false, true]);
    expect(game.getResult(early)).toEqual({ winnerUserId: A, isDraw: false });
    expect(early.rounds).toHaveLength(7);
    expect(game.currentTurnUserId(early)).toBeNull();
    // 3-0 after 6 rounds: B could still level with its 3 rounds left.
    expect(game.isFinished(play([true, false, true, false, true, false]))).toBe(
      false,
    );
    // The second seeker can also win early: 0-3 after 7, A has 2 rounds left.
    const forB = play([false, true, false, true, false, true, false]);
    expect(game.getResult(forB)).toEqual({ winnerUserId: B, isDraw: false });
  });

  it('plays all 12 rounds when close, and the higher score wins', () => {
    // A finds in rounds 1 and 3; B in round 2: 2-1 after 12.
    const outcomes = Array<boolean>(12).fill(false);
    outcomes[0] = outcomes[1] = outcomes[2] = true;
    const before = play(outcomes.slice(0, 11));
    expect(game.isFinished(before)).toBe(false);
    expect(game.getResult(play(outcomes))).toEqual({
      winnerUserId: A,
      isDraw: false,
    });
  });

  it('goes to sudden death when level after 12, decided only by a split pair', () => {
    const level = play(Array<boolean>(12).fill(false));
    expect(game.isFinished(level)).toBe(false);
    expect(game.viewStateFor(level, null)).toMatchObject({
      roundNumber: 13,
      inSuddenDeath: true,
    });
    // Both find: not decided.
    const bothFind = round(round(level, 1, 1), 1, 1);
    expect(game.isFinished(bothFind)).toBe(false);
    // A finds, then (after A's find alone) the pair is still open.
    const aFinds = round(bothFind, 2, 2);
    expect(game.isFinished(aFinds)).toBe(false);
    // B misses: A wins the pair.
    const done = round(aFinds, 3, 1);
    expect(game.getResult(done)).toEqual({ winnerUserId: A, isDraw: false });
    expect(done.rounds).toHaveLength(16);
  });

  it('lets the second seeker win a sudden-death pair', () => {
    const level = play(Array<boolean>(12).fill(false));
    const done = round(round(level, 1, 2), 1, 1);
    expect(game.getResult(done)).toEqual({ winnerUserId: B, isDraw: false });
  });

  it('is a draw after five level sudden-death pairs', () => {
    expect(game.getResult(play(Array<boolean>(22).fill(false)))).toEqual({
      winnerUserId: null,
      isDraw: true,
    });
    expect(game.isFinished(play(Array<boolean>(21).fill(false)))).toBe(false);
    expect(game.isFinished(play(Array<boolean>(20).fill(true)))).toBe(false);
  });

  it('refuses moves once finished', () => {
    const done = play([true, false, true, false, true, false, true]);
    expect(game.validateMove(done, B, { hide: 1 }).reason).toBe(
      'This match has already ended',
    );
    expect(game.validateMove(done, A, { guess: 1 }).reason).toBe(
      'This match has already ended',
    );
  });

  it('round-trips through serialization', () => {
    const state = round(game.createInitialState([A, B]), 2, 2);
    expect(game.deserializeState(game.serializeState(state))).toEqual(state);
  });

  describe('hidden marble', () => {
    const hidden = game.applyMove(game.createInitialState([A, B]), B, {
      hide: 3,
    });

    it('is shown only to the hider', () => {
      expect(game.viewStateFor(hidden, B)).toMatchObject({
        hiderUserId: B,
        seekerUserId: A,
        hiderHasChosen: true,
        pendingCup: 3,
        roundNumber: 1,
        inSuddenDeath: false,
      });
      for (const viewer of [A, null, 'stranger']) {
        const view = game.viewStateFor(hidden, viewer);
        expect(view.hiderHasChosen).toBe(true);
        expect(view).not.toHaveProperty('pendingCup');
        expect(JSON.stringify(view)).not.toContain('"pendingCup"');
      }
    });

    it('is not shown to anyone before it is hidden, or once finished', () => {
      const fresh = game.viewStateFor(game.createInitialState([A, B]), B);
      expect(fresh.hiderHasChosen).toBe(false);
      expect(fresh).not.toHaveProperty('pendingCup');
      const done = play([true, false, true, false, true, false, true]);
      expect(game.viewStateFor(done, A)).toMatchObject({
        seekerUserId: null,
        hiderUserId: null,
        roundNumber: 7,
      });
    });

    it('is shown to everyone once the round is resolved', () => {
      const resolved = game.applyMove(hidden, A, { guess: 1 });
      expect(game.viewStateFor(resolved, null).rounds[0]).toMatchObject({
        hiddenCup: 3,
        guessedCup: 1,
        found: false,
      });
    });

    it('goes through the registry', () => {
      const registry = new GameRegistry([game]);
      const view = registry.viewState(
        'find_the_marble',
        game.serializeState(hidden),
        A,
      );
      expect(view).not.toHaveProperty('pendingCup');
      expect(
        registry.viewState('find_the_marble', game.serializeState(hidden), B),
      ).toHaveProperty('pendingCup', 3);
    });
  });
});
