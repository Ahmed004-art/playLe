import { describe, expect, it } from 'vitest';
import type { LudoRng } from './ludo-rng.js';
import { LudoModule } from './ludo.module-impl.js';
import {
  HOME_PROGRESS,
  YARD,
  trackSquare,
  type LudoState,
} from './ludo.types.js';

const A = 'user-a';
const B = 'user-b';
const C = 'user-c';
const D = 'user-d';

/** A scripted die: rolls in order, then fails loudly if one more is asked. */
class ScriptedRng implements LudoRng {
  constructor(
    private readonly rolls: number[] = [],
    private readonly first = 0,
  ) {}
  rollDie(): number {
    const next = this.rolls.shift();
    if (next === undefined) throw new Error('No scripted roll left');
    return next;
  }
  pickFirstPlayer(): number {
    return this.first;
  }
}

function game(rolls: number[] = [], first = 0) {
  return new LudoModule(new ScriptedRng(rolls, first));
}

/** A state with the given token positions (by player index). */
function withTokens(
  ludo: LudoModule,
  ids: string[],
  tokens: number[][],
  currentIndex = 0,
): LudoState {
  const state = ludo.createInitialState(ids);
  return {
    ...state,
    currentIndex,
    players: state.players.map((p, i) => ({
      ...p,
      tokens: tokens[i] ?? p.tokens,
    })),
  };
}

function roll(ludo: LudoModule, state: LudoState): LudoState {
  const userId = ludo.currentTurnUserId(state)!;
  expect(ludo.validateMove(state, userId, { action: 'roll' })).toEqual({
    valid: true,
  });
  return ludo.applyMove(state, userId, { action: 'roll' });
}

function move(ludo: LudoModule, state: LudoState, token: number): LudoState {
  const userId = ludo.currentTurnUserId(state)!;
  const m = { action: 'move' as const, token };
  expect(ludo.validateMove(state, userId, m)).toEqual({ valid: true });
  return ludo.applyMove(state, userId, m);
}

describe('LudoModule', () => {
  describe('setup', () => {
    it('seats 2 players opposite each other, and 3 or 4 clockwise', () => {
      const ludo = game();
      expect(
        ludo.createInitialState([A, B]).players.map((p) => p.seat),
      ).toEqual([0, 2]);
      expect(
        ludo.createInitialState([A, B, C]).players.map((p) => p.seat),
      ).toEqual([0, 1, 2]);
      const four = ludo.createInitialState([A, B, C, D]);
      expect(four.players.map((p) => p.seat)).toEqual([0, 1, 2, 3]);
      for (const p of four.players) {
        expect(p.tokens).toEqual([YARD, YARD, YARD, YARD]);
        expect(p.eliminated).toBe(false);
      }
      expect(four.phase).toBe('ROLL');
      expect(ludo.getResult(four)).toBeNull();
    });

    it('lets the server pick the first player at random', () => {
      for (const first of [0, 1, 2]) {
        const state = game([], first).createInitialState([A, B, C]);
        expect(state.currentIndex).toBe(first);
        expect(game([], first).currentTurnUserId(state)).toBe([A, B, C][first]);
      }
      expect(() => game([], 3).createInitialState([A, B, C])).toThrow();
    });

    it('needs 2 to 4 distinct players', () => {
      const ludo = game();
      expect(() => ludo.createInitialState([A])).toThrow();
      expect(() => ludo.createInitialState([A, B, C, D, 'e'])).toThrow();
      expect(() => ludo.createInitialState([A, A])).toThrow();
    });
  });

  describe('starting tokens', () => {
    it('needs a 6 to leave the yard; otherwise the turn passes', () => {
      const ludo = game([5]);
      const next = roll(ludo, ludo.createInitialState([A, B]));
      expect(next.players[0].tokens).toEqual([YARD, YARD, YARD, YARD]);
      expect(next.currentIndex).toBe(1);
      expect(next.events.map((e) => e.kind)).toEqual(['ROLL', 'NO_MOVE']);
    });

    it('a 6 brings a token out automatically (all yard moves are the same) and earns another roll', () => {
      const ludo = game([6]);
      const next = roll(ludo, ludo.createInitialState([A, B]));
      expect(next.players[0].tokens).toEqual([0, YARD, YARD, YARD]);
      expect(next.currentIndex).toBe(0);
      expect(next.phase).toBe('ROLL');
      expect(next.events.at(-1)).toMatchObject({
        kind: 'MOVE',
        token: 0,
        from: YARD,
        to: 0,
        auto: true,
      });
    });
  });

  describe('moving', () => {
    it('asks for a choice when several moves differ, and rejects bad choices', () => {
      const ludo = game([6]);
      const state = withTokens(ludo, [A, B], [[10, YARD, YARD, YARD]]);
      const rolled = roll(ludo, state);
      expect(rolled.phase).toBe('MOVE');
      expect(rolled.dice).toBe(6);
      expect(ludo.viewStateFor(rolled).legalTokens).toEqual([0, 1, 2, 3]);

      for (const bad of [
        { action: 'roll' },
        { action: 'move', token: 4 },
        { action: 'move', token: 1.5 },
        { action: 'move', token: '0' },
        { action: 'move' },
        null,
      ]) {
        expect(ludo.validateMove(rolled, A, bad).valid).toBe(false);
      }
      expect(
        ludo.validateMove(rolled, B, { action: 'move', token: 0 }),
      ).toEqual({ valid: false, reason: 'It is not your turn' });

      const moved = move(ludo, rolled, 0);
      expect(moved.players[0].tokens[0]).toBe(16);
      expect(moved.currentIndex).toBe(0); // a 6: another roll
    });

    it('a roll that cannot be used by a token makes that token illegal', () => {
      const ludo = game([4]);
      const state = withTokens(ludo, [A, B], [[53, 20, YARD, YARD]]);
      const rolled = roll(ludo, state);
      // Only token 1 can move 4 (53 + 4 overshoots home): played for you.
      expect(rolled.players[0].tokens).toEqual([53, 24, YARD, YARD]);
      expect(rolled.currentIndex).toBe(1);
    });

    it('requires an exact roll home; with no legal move the turn passes', () => {
      const ludo = game([5]);
      const state = withTokens(ludo, [A, B], [[53, HOME_PROGRESS, YARD, YARD]]);
      const rolled = roll(ludo, state);
      expect(rolled.players[0].tokens[0]).toBe(53);
      expect(rolled.currentIndex).toBe(1);
      expect(rolled.events.at(-1)).toEqual({ kind: 'NO_MOVE', userId: A });
    });

    it('a 6 with no legal move still earns another roll', () => {
      const ludo = game([6]);
      const state = withTokens(ludo, [A, B], [[53, 54, 55, HOME_PROGRESS]]);
      const rolled = roll(ludo, state);
      expect(rolled.currentIndex).toBe(0);
      expect(rolled.phase).toBe('ROLL');
      expect(rolled.sixesInRow).toBe(1);
    });

    it('tokens of the same player may share a square', () => {
      const ludo = game([3]);
      const state = withTokens(ludo, [A, B], [[7, 10, YARD, YARD]]);
      const rolled = roll(ludo, state);
      const moved = move(ludo, rolled, 0);
      expect(moved.players[0].tokens.slice(0, 2)).toEqual([10, 10]);
    });

    it('moves stacked tokens automatically (one distinct move)', () => {
      const ludo = game([2]);
      const state = withTokens(ludo, [A, B], [[10, 10, YARD, YARD]]);
      const rolled = roll(ludo, state);
      expect(rolled.players[0].tokens).toEqual([12, 10, YARD, YARD]);
    });
  });

  describe('capturing', () => {
    // A (seat 0) at progress 7 rolls 3 to square 10. B (seat 2) reaches
    // square 10 at progress 36.
    const bOnSquare10 = 36;

    it('captures a single opponent token on a non-safe square, with a bonus roll', () => {
      expect(trackSquare(2, bOnSquare10)).toBe(10);
      const ludo = game([3]);
      const state = withTokens(
        ludo,
        [A, B],
        [
          [7, YARD, YARD, YARD],
          [bOnSquare10, YARD, YARD, YARD],
        ],
      );
      const next = roll(ludo, state);
      expect(next.players[0].tokens[0]).toBe(10);
      expect(next.players[1].tokens[0]).toBe(YARD);
      expect(next.currentIndex).toBe(0);
      expect(next.phase).toBe('ROLL');
      expect(next.events.at(-1)).toMatchObject({
        kind: 'MOVE',
        captured: [{ userId: B, token: 0 }],
      });
    });

    it('never captures on a safe square', () => {
      // Square 21 is a star; B (seat 2) is there at progress 47.
      expect(trackSquare(2, 47)).toBe(21);
      const ludo = game([3]);
      const state = withTokens(
        ludo,
        [A, B],
        [
          [18, YARD, YARD, YARD],
          [47, YARD, YARD, YARD],
        ],
      );
      const next = roll(ludo, state);
      expect(next.players[0].tokens[0]).toBe(21);
      expect(next.players[1].tokens[0]).toBe(47);
      expect(next.currentIndex).toBe(1); // no bonus
    });

    it('never captures on a start square', () => {
      // Square 26 is seat 2's start; B is there at progress 0.
      const ludo = game([3]);
      const state = withTokens(
        ludo,
        [A, B],
        [
          [23, YARD, YARD, YARD],
          [0, YARD, YARD, YARD],
        ],
      );
      const next = roll(ludo, state);
      expect(next.players[1].tokens[0]).toBe(0);
    });

    it('does not capture when more than one opponent token is there', () => {
      // 4 players: B (seat 1) and C (seat 3) both on square 10.
      expect(trackSquare(1, 49)).toBe(10);
      expect(trackSquare(3, 23)).toBe(10);
      const ludo = game([3, 3]);
      const four = withTokens(
        ludo,
        [A, B, C, D],
        [
          [7, YARD, YARD, YARD],
          [49, YARD, YARD, YARD],
          [YARD, YARD, YARD, YARD],
          [23, YARD, YARD, YARD],
        ],
      );
      const next = roll(ludo, four);
      expect(next.players[1].tokens[0]).toBe(49);
      expect(next.players[3].tokens[0]).toBe(23);
      expect(next.currentIndex).toBe(1);

      // Two tokens of the same opponent: no capture either.
      const two = withTokens(
        ludo,
        [A, B],
        [
          [7, YARD, YARD, YARD],
          [bOnSquare10, bOnSquare10, YARD, YARD],
        ],
      );
      const after = roll(ludo, two);
      expect(after.players[1].tokens).toEqual([
        bOnSquare10,
        bOnSquare10,
        YARD,
        YARD,
      ]);
    });

    it('cannot capture tokens in a home column', () => {
      const ludo = game([3]);
      const state = withTokens(
        ludo,
        [A, B],
        [
          [7, YARD, YARD, YARD],
          [52, YARD, YARD, YARD],
        ],
      );
      const next = roll(ludo, state);
      expect(next.players[1].tokens[0]).toBe(52);
    });
  });

  describe('bonus rolls and sixes', () => {
    it('a token reaching home earns another roll', () => {
      const ludo = game([3]);
      const state = withTokens(ludo, [A, B], [[53, YARD, YARD, YARD]]);
      const next = roll(ludo, state);
      expect(next.players[0].tokens[0]).toBe(HOME_PROGRESS);
      expect(next.currentIndex).toBe(0);
      expect(next.phase).toBe('ROLL');
    });

    it('a third 6 in a row is cancelled and ends the turn', () => {
      const ludo = game([6, 6, 6]);
      let state = ludo.createInitialState([A, B]);
      state = roll(ludo, state); // 6: token 0 out (auto)
      expect(state.sixesInRow).toBe(1);
      state = roll(ludo, state); // 6: token 0 on, or a new token out
      expect(state.phase).toBe('MOVE');
      state = move(ludo, state, 0); // token 0 to 6
      expect(state.sixesInRow).toBe(2);
      const tokensBefore = state.players[0].tokens;
      state = roll(ludo, state); // third 6
      expect(state.players[0].tokens).toEqual(tokensBefore);
      expect(state.currentIndex).toBe(1);
      expect(state.sixesInRow).toBe(0);
      expect(state.events.at(-1)).toEqual({ kind: 'THIRD_SIX', userId: A });
    });

    it('a non-6 resets the count of sixes', () => {
      const ludo = game([6, 3]);
      const state = withTokens(
        ludo,
        [A, B],
        [
          [7, YARD, YARD, YARD],
          [36, YARD, YARD, YARD],
        ],
      );
      let next = roll(ludo, state); // 6: choose
      next = move(ludo, next, 0); // 7 -> 13 (safe start square of seat 1)
      expect(next.sixesInRow).toBe(1);
      next = roll(ludo, next); // 3: auto, 13 -> 16
      expect(next.sixesInRow).toBe(0);
      expect(next.currentIndex).toBe(1);
    });
  });

  describe('winning', () => {
    it('the first player with all four tokens home wins', () => {
      const ludo = game([3]);
      const state = withTokens(
        ludo,
        [A, B, C],
        [[HOME_PROGRESS, HOME_PROGRESS, HOME_PROGRESS, 53]],
      );
      const won = roll(ludo, state);
      expect(ludo.getResult(won)).toEqual({ winnerUserId: A, isDraw: false });
      expect(ludo.currentTurnUserId(won)).toBeNull();
      expect(ludo.validateMove(won, B, { action: 'roll' }).reason).toBe(
        'This match has already ended',
      );
    });
  });

  describe('elimination', () => {
    it('removes a player who is not on turn; play continues', () => {
      const ludo = game();
      const state = withTokens(ludo, [A, B, C, D], [[], [10, 20, YARD, YARD]]);
      const next = ludo.eliminatePlayer(state, B);
      expect(next.players[1]).toMatchObject({
        eliminated: true,
        tokens: [YARD, YARD, YARD, YARD],
      });
      expect(next.currentIndex).toBe(0);
      expect(ludo.activePlayerIds(next)).toEqual([A, C, D]);
      expect(ludo.isFinished(next)).toBe(false);
      expect(ludo.validateMove(next, B, { action: 'roll' }).reason).toBe(
        'You have been eliminated from this match',
      );
    });

    it('passes the turn on when the player on turn is eliminated, skipping eliminated players', () => {
      const ludo = game([4]);
      let state = ludo.createInitialState([A, B, C, D]);
      state = ludo.eliminatePlayer(state, B);
      state = ludo.eliminatePlayer(state, A); // A was on turn
      expect(ludo.currentTurnUserId(state)).toBe(C);
      expect(state.phase).toBe('ROLL');
      state = roll(ludo, state); // C: no move, passes to D
      expect(ludo.currentTurnUserId(state)).toBe(D);
      state = { ...state, phase: 'ROLL' };
      const ludo2 = game([1]);
      state = roll(ludo2, state); // D: passes to C, skipping A and B
      expect(ludo2.currentTurnUserId(state)).toBe(C);
    });

    it('drops a pending roll when the player on turn is eliminated mid-move', () => {
      const ludo = game([6]);
      const state = withTokens(ludo, [A, B, C], [[10, YARD, YARD, YARD]]);
      const rolled = roll(ludo, state);
      expect(rolled.phase).toBe('MOVE');
      const next = ludo.eliminatePlayer(rolled, A);
      expect(next).toMatchObject({
        phase: 'ROLL',
        dice: null,
        sixesInRow: 0,
        currentIndex: 1,
      });
    });

    it('the last player standing wins', () => {
      const ludo = game();
      let state = ludo.createInitialState([A, B, C]);
      state = ludo.eliminatePlayer(state, A);
      expect(ludo.isFinished(state)).toBe(false);
      state = ludo.eliminatePlayer(state, C);
      expect(ludo.getResult(state)).toEqual({ winnerUserId: B, isDraw: false });
    });

    it('in a two-player game, eliminating one player ends it for the other', () => {
      const ludo = game();
      const state = ludo.eliminatePlayer(ludo.createInitialState([A, B]), A);
      expect(ludo.getResult(state)).toEqual({ winnerUserId: B, isDraw: false });
    });

    it('ignores an already-eliminated player or a stranger', () => {
      const ludo = game();
      const once = ludo.eliminatePlayer(ludo.createInitialState([A, B, C]), B);
      expect(ludo.eliminatePlayer(once, B)).toBe(once);
      expect(ludo.eliminatePlayer(once, 'stranger')).toBe(once);
    });
  });

  it('round-trips through serialization, and shows the same view to everyone', () => {
    const ludo = game([6]);
    const state = roll(ludo, ludo.createInitialState([A, B]));
    expect(ludo.deserializeState(ludo.serializeState(state))).toEqual(state);
    expect(ludo.viewStateFor(state)).toMatchObject({
      currentTurnUserId: A,
      legalTokens: [],
    });
  });

  it('keeps only the most recent events', () => {
    const ludo = game(Array<number>(20).fill(1));
    let state = ludo.createInitialState([A, B]);
    for (let i = 0; i < 20; i++) state = roll(ludo, state);
    expect(state.events.length).toBe(12);
  });
});
