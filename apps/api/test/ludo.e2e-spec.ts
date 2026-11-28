import { randomUUID } from 'node:crypto';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MatchTimeoutService } from '../src/matches/match-timeout.service.js';
import type { Prisma } from '@prisma/client';
import { LUDO_RNG, type LudoRng } from '../src/games/ludo/ludo-rng.js';
import type { LudoState } from '../src/games/ludo/ludo.types.js';

/**
 * Ludo against the real API, PostgreSQL and Redis (ADR-030): player-count
 * matchmaking for 2, 3 and 4 players; server-rolled dice (scripted here
 * through the same `LUDO_RNG` token); captures, bonus rolls and the third-6
 * rule; elimination by resignation, timeout and disconnect in multi-player
 * games, with two-player games keeping the existing match-loss behaviour; and
 * settlement of 2-, 3- and 4-player stakes through the unchanged pipeline.
 */
const GAME = 'ludo';

type TestUser = { accessToken: string; userId: string };

/** A scripted die and first-player pick, shared with the app under test. */
const rng: LudoRng & { rolls: number[]; first: number } = {
  rolls: [],
  first: 0,
  rollDie() {
    const next = this.rolls.shift();
    if (next === undefined) throw new Error('No scripted roll left');
    return next;
  },
  pickFirstPlayer() {
    return this.first;
  },
};

describe('Ludo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let matchTimeoutService: MatchTimeoutService;
  let seededEnabled: boolean | undefined;
  const runId = randomUUID().slice(0, 8);

  const email = (label: string) => `${label}-${runId}@example.com`;
  const username = (label: string) =>
    `${label.replace(/[^a-z0-9]/gi, '').slice(0, 6)}${randomUUID().replace(/-/g, '').slice(0, 10)}`.slice(
      0,
      20,
    );

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LUDO_RNG)
      .useValue(rng)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = moduleFixture.get(PrismaService);
    matchTimeoutService = moduleFixture.get(MatchTimeoutService);

    seededEnabled = (await prisma.game.findUnique({ where: { id: GAME } }))
      ?.enabled;
    await prisma.game.update({
      where: { id: GAME },
      data: { enabled: true },
    });
  }, 30000);

  afterAll(async () => {
    await prisma.game.update({
      where: { id: GAME },
      data: { enabled: false },
    });

    const users = await prisma.user.findMany({
      where: { email: { contains: runId } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);

    const matchIds = (
      await prisma.matchPlayer.findMany({
        where: { userId: { in: userIds } },
        select: { matchId: true },
      })
    ).map((m) => m.matchId);

    const matchStakeIds = (
      await prisma.matchStake.findMany({
        where: { matchId: { in: matchIds } },
        select: { id: true },
      })
    ).map((s) => s.id);
    await prisma.settlement.deleteMany({
      where: { matchStakeId: { in: matchStakeIds } },
    });
    await prisma.matchStake.deleteMany({
      where: { id: { in: matchStakeIds } },
    });
    await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
    await prisma.challenge.deleteMany({
      where: {
        OR: [
          { challengerId: { in: userIds } },
          { opponentId: { in: userIds } },
        ],
      },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.ledgerEntry.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.withdrawal.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.deposit.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    // Self-exclusion tests create these; the FK to User is not cascading.
    await prisma.responsibleGamingRestriction.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  /**
   * Every registration gets a fresh email (a per-call sequence number), so
   * helpers and `it.each` cases can reuse a label without colliding.
   */
  let userSeq = 0;
  async function registerUser(label: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: email(`${label}${userSeq++}`),
        username: username(label),
        password: 'Passw0rd1',
        dateOfBirth: '2000-01-01',
      })
      .expect(201);
    return { accessToken: res.body.accessToken, userId: res.body.user.id };
  }

  async function makeAdmin(userId: string): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { role: 'ADMIN' },
    });
  }

  async function creditViaAdmin(
    adminToken: string,
    userId: string,
    amountMinor: string,
  ): Promise<void> {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/wallets/${userId}/adjustments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        direction: 'CREDIT',
        amountMinor,
        reason: 'Test fixture credit for e2e setup',
      })
      .expect(200);
  }

  /** Creates an ACTIVE match (challenger = seat 0 = x, who attacks first). */
  async function createActiveMatch(
    labelPrefix: string,
  ): Promise<{ matchId: string; x: TestUser; o: TestUser }> {
    const x = await registerUser(`${labelPrefix}x`);
    const o = await registerUser(`${labelPrefix}o`);

    const challenge = await request(app.getHttpServer())
      .post('/api/v1/challenges')
      .set('Authorization', `Bearer ${x.accessToken}`)
      .send({ gameId: GAME, opponentUserId: o.userId })
      .expect(201);

    const accepted = await request(app.getHttpServer())
      .post(`/api/v1/challenges/${challenge.body.id}/accept`)
      .set('Authorization', `Bearer ${o.accessToken}`)
      .expect(200);

    return { matchId: accepted.body.matchId as string, x, o };
  }

  function postCommand(
    accessToken: string,
    matchId: string,
    body: {
      commandId?: string;
      type?: string;
      payload?: Record<string, unknown>;
    },
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/matches/${matchId}/commands`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        commandId: body.commandId ?? randomUUID(),
        type: body.type,
        payload: body.payload ?? {},
      });
  }

  function getMatch(accessToken: string, matchId: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/matches/${matchId}`)
      .set('Authorization', `Bearer ${accessToken}`);
  }

  // ---------------------------------------------------------------------
  // Ludo-specific helpers.
  // ---------------------------------------------------------------------

  /**
   * Forms a match of `n` players through matchmaking, in join order (the
   * seat order), optionally staked; every player confirms the stake.
   */
  async function formMatch(
    n: number,
    label: string,
    stakeAmountMinor?: string,
  ): Promise<{ matchId: string; players: TestUser[] }> {
    const players: TestUser[] = [];
    for (let i = 0; i < n; i++)
      players.push(await registerUser(`${label}${i}`));
    if (stakeAmountMinor) {
      const admin = await registerUser(`${label}a`);
      await makeAdmin(admin.userId);
      for (const p of players) {
        await creditViaAdmin(admin.accessToken, p.userId, '100000');
      }
    }
    let matchId: string | undefined;
    for (let i = 0; i < n; i++) {
      const res = await join(players[i], n, stakeAmountMinor).expect(200);
      if (i < n - 1) {
        expect(res.body.status).toBe('QUEUED');
      } else {
        expect(res.body.status).toBe('MATCHED');
        matchId = res.body.matchId as string;
      }
    }
    if (stakeAmountMinor) {
      for (const p of players) {
        await request(app.getHttpServer())
          .post(`/api/v1/matches/${matchId}/stake/confirm`)
          .set('Authorization', `Bearer ${p.accessToken}`)
          .expect(200);
      }
    }
    return { matchId: matchId!, players };
  }

  function join(user: TestUser, playerCount?: number, stake?: string) {
    return request(app.getHttpServer())
      .post('/api/v1/matchmaking/join')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        gameId: GAME,
        ...(playerCount !== undefined && { playerCount }),
        ...(stake && { stake: { amountMinor: stake, currency: 'SLE' } }),
      });
  }

  function leave(user: TestUser) {
    return request(app.getHttpServer())
      .post('/api/v1/matchmaking/leave')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);
  }

  const roll = (user: TestUser, matchId: string) =>
    postCommand(user.accessToken, matchId, { payload: { action: 'roll' } });
  const moveToken = (user: TestUser, matchId: string, token: number) =>
    postCommand(user.accessToken, matchId, {
      payload: { action: 'move', token },
    });
  const resign = (user: TestUser, matchId: string) =>
    postCommand(user.accessToken, matchId, { type: 'RESIGN' });

  async function dbState(matchId: string): Promise<LudoState> {
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
    });
    return match.state as unknown as LudoState;
  }

  /** Puts tokens in place directly, as the Checkers tests do with boards. */
  async function placeTokens(matchId: string, tokens: number[][]) {
    const state = await dbState(matchId);
    state.players = state.players.map((p, i) => ({
      ...p,
      tokens: tokens[i] ?? p.tokens,
    }));
    await prisma.match.update({
      where: { id: matchId },
      data: { state: state as unknown as Prisma.InputJsonValue },
    });
  }

  const expire = (matchId: string) =>
    prisma.match.update({
      where: { id: matchId },
      data: { turnDeadlineAt: new Date(Date.now() - 1000) },
    });

  async function disconnect(matchId: string, user: TestUser) {
    await prisma.matchPlayer.update({
      where: { matchId_userId: { matchId, userId: user.userId } },
      data: { disconnectedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
  }

  async function wallet(userId: string) {
    const w = await prisma.wallet.findUniqueOrThrow({ where: { userId } });
    return {
      available: w.availableBalanceMinor,
      held: w.heldBalanceMinor,
    };
  }

  async function settlementOf(matchId: string) {
    const stake = await prisma.matchStake.findUniqueOrThrow({
      where: { matchId },
      include: { settlement: { include: { entries: true } } },
    });
    return stake.settlement!;
  }

  // ---------------------------------------------------------------------

  describe('catalog availability', () => {
    it('ships disabled for 2-4 players, with a 30s clock', async () => {
      expect(seededEnabled).toBe(false);
      const game = await prisma.game.findUniqueOrThrow({ where: { id: GAME } });
      expect(game).toMatchObject({
        minPlayers: 2,
        maxPlayers: 4,
        turnTimeoutSeconds: 30,
      });
    });

    it('cannot be matchmade or challenged while disabled', async () => {
      await prisma.game.update({
        where: { id: GAME },
        data: { enabled: false },
      });
      try {
        const x = await registerUser('ldisx');
        const o = await registerUser('ldiso');
        expect((await join(x, 3)).status).toBeGreaterThanOrEqual(400);
        const challenge = await request(app.getHttpServer())
          .post('/api/v1/challenges')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .send({ gameId: GAME, opponentUserId: o.userId });
        expect(challenge.status).toBeGreaterThanOrEqual(400);
      } finally {
        await prisma.game.update({
          where: { id: GAME },
          data: { enabled: true },
        });
      }
    });
  });

  describe('player-count matchmaking', () => {
    it.each([2, 3, 4])(
      'forms a %i-player match only once that many have joined',
      async (n) => {
        rng.first = 0;
        const { matchId, players } = await formMatch(n, `lmm${n}`);
        const match = await prisma.match.findUniqueOrThrow({
          where: { id: matchId },
          include: { players: true },
        });
        expect(match.status).toBe('ACTIVE');
        expect(match.players).toHaveLength(n);
        const state = match.state as unknown as LudoState;
        expect(state.players.map((p) => p.userId)).toEqual(
          players.map((p) => p.userId),
        );
        expect(state.players.map((p) => p.seat)).toEqual(
          n === 2 ? [0, 2] : [0, 1, 2, 3].slice(0, n),
        );
      },
    );

    it('defaults to 2 players when no count is given', async () => {
      const x = await registerUser('ldef');
      const o = await registerUser('ldef');
      expect((await join(x).expect(200)).body.status).toBe('QUEUED');
      const res = await join(o, 2).expect(200);
      expect(res.body.status).toBe('MATCHED');
    });

    it('never mixes players who asked for different counts', async () => {
      const three = await registerUser('lmix3');
      const four = await registerUser('lmix4');
      const two = await registerUser('lmix2');
      expect((await join(three, 3).expect(200)).body.status).toBe('QUEUED');
      expect((await join(four, 4).expect(200)).body.status).toBe('QUEUED');
      expect((await join(two, 2).expect(200)).body.status).toBe('QUEUED');
      await leave(three);
      await leave(four);
      await leave(two);
    });

    it('never mixes free and staked players of the same count', async () => {
      const admin = await registerUser('lfsa');
      await makeAdmin(admin.userId);
      const staked = await registerUser('lfss');
      await creditViaAdmin(admin.accessToken, staked.userId, '100000');
      const free1 = await registerUser('lfsf');
      const free2 = await registerUser('lfsg');
      expect((await join(staked, 3, '1000').expect(200)).body.status).toBe(
        'QUEUED',
      );
      expect((await join(free1, 3).expect(200)).body.status).toBe('QUEUED');
      expect((await join(free2, 3).expect(200)).body.status).toBe('QUEUED');
      await leave(staked);
      await leave(free1);
      await leave(free2);
    });

    it('rejects a count the game does not support', async () => {
      const x = await registerUser('lbad');
      await join(x, 1).expect(400);
      await join(x, 5).expect(400);
      // Another game is still exactly two players.
      const res = await request(app.getHttpServer())
        .post('/api/v1/matchmaking/join')
        .set('Authorization', `Bearer ${x.accessToken}`)
        .send({ gameId: 'tic_tac_toe', playerCount: 3 });
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('exactly 2 players');
    });

    it('direct challenges stay one-to-one: a 2-player Ludo match', async () => {
      const { matchId } = await createActiveMatch('lchal');
      const state = await dbState(matchId);
      expect(state.players.map((p) => p.seat)).toEqual([0, 2]);
    });
  });

  describe('server-authoritative play', () => {
    it('starts with the randomly chosen player, and only the server rolls', async () => {
      rng.first = 2;
      const { matchId, players } = await formMatch(3, 'lfirst');
      const [a, b, c] = players;
      const view = await getMatch(a.accessToken, matchId).expect(200);
      expect(view.body.state.currentTurnUserId).toBe(c.userId);

      // Out of turn, or a client-chosen value: rejected, nothing changes.
      expect((await roll(a, matchId).expect(200)).body.resultStatus).toBe(
        'REJECTED',
      );
      const forged = await postCommand(c.accessToken, matchId, {
        payload: { action: 'roll', value: 6 },
      }).expect(200);
      expect(forged.body.resultStatus).toBe('REJECTED');

      rng.rolls.push(2);
      expect((await roll(c, matchId).expect(200)).body.resultStatus).toBe(
        'ACCEPTED',
      );
      const after = await getMatch(b.accessToken, matchId).expect(200);
      expect(after.body.state.events).toEqual([
        { kind: 'ROLL', userId: c.userId, value: 2 },
        { kind: 'NO_MOVE', userId: c.userId },
      ]);
      // Clockwise from seat 2 in a 3-player game: back to seat 0.
      expect(after.body.state.currentTurnUserId).toBe(a.userId);
      expect(after.body.turnDeadlineAt).not.toBeNull();
    });

    it('plays a 6, a choice of token and a bonus roll through the API', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'lplay');
      const [a, b] = players;

      rng.rolls.push(6); // out automatically, then roll again
      await roll(a, matchId).expect(200);
      let state = await dbState(matchId);
      expect(state.players[0].tokens).toEqual([0, -1, -1, -1]);
      expect(state.currentIndex).toBe(0);

      rng.rolls.push(6); // a real choice now
      await roll(a, matchId).expect(200);
      const view = await getMatch(b.accessToken, matchId).expect(200);
      expect(view.body.state).toMatchObject({
        phase: 'MOVE',
        dice: 6,
        legalTokens: [0, 1, 2, 3],
      });
      expect(
        (await moveToken(b, matchId, 0).expect(200)).body.resultStatus,
      ).toBe('REJECTED');
      await moveToken(a, matchId, 0).expect(200);
      state = await dbState(matchId);
      expect(state.players[0].tokens[0]).toBe(6);

      rng.rolls.push(6); // third 6 in a row: cancelled, turn passes
      await roll(a, matchId).expect(200);
      state = await dbState(matchId);
      expect(state.players[0].tokens).toEqual([6, -1, -1, -1]);
      expect(state.currentIndex).toBe(1);
      expect(state.events.at(-1)).toEqual({
        kind: 'THIRD_SIX',
        userId: a.userId,
      });
    });

    it('captures a single opponent token, with a bonus roll, and not on a safe square', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'lcap');
      const [a, b] = players;
      // A at progress 7; B (seat 2) at progress 36 = square 10, and at 47 =
      // star square 21.
      await placeTokens(matchId, [
        [7, 18, -1, -1],
        [36, 47, -1, -1],
      ]);
      rng.rolls.push(3);
      await roll(a, matchId).expect(200);
      await moveToken(a, matchId, 0).expect(200);
      let state = await dbState(matchId);
      expect(state.players[1].tokens).toEqual([-1, 47, -1, -1]);
      expect(state.currentIndex).toBe(0); // bonus roll

      rng.rolls.push(3);
      await roll(a, matchId).expect(200);
      await moveToken(a, matchId, 1).expect(200); // to star square 21
      state = await dbState(matchId);
      expect(state.players[1].tokens).toEqual([-1, 47, -1, -1]);
      expect(state.currentIndex).toBe(1);
      expect((await roll(a, matchId).expect(200)).body.resultStatus).toBe(
        'REJECTED',
      );
      void b;
    });

    it('a token reaching home earns a bonus roll; exact rolls only', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'lhome');
      const [a] = players;
      await placeTokens(matchId, [[53, 20, -1, -1]]);
      rng.rolls.push(3);
      await roll(a, matchId).expect(200);
      const choice = await getMatch(a.accessToken, matchId).expect(200);
      expect(choice.body.state.legalTokens).toEqual([0, 1]);
      await moveToken(a, matchId, 0).expect(200);
      const state = await dbState(matchId);
      expect(state.players[0].tokens[0]).toBe(56);
      expect(state.currentIndex).toBe(0);
    });
  });

  describe('elimination (3-4 players)', () => {
    it('a resigning player is eliminated and play continues', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(3, 'lres');
      const [a, b, c] = players;
      await resign(b, matchId).expect(200);

      const match = await getMatch(c.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('ACTIVE');
      expect(match.body.winnerUserId).toBeNull();
      expect(match.body.state.players[1]).toMatchObject({
        userId: b.userId,
        eliminated: true,
      });
      expect(match.body.state.currentTurnUserId).toBe(a.userId);
      expect((await roll(b, matchId).expect(200)).body.resultStatus).toBe(
        'REJECTED',
      );
      const again = await resign(b, matchId).expect(200);
      expect(again.body.resultStatus).toBe('REJECTED');
      expect(again.body.rejectionReason).toBe(
        'You have been eliminated from this match',
      );
    });

    it('a timed-out player is eliminated, the next player gets a fresh clock, and eliminated players are skipped', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(4, 'ltime');
      const [a, b, c, d] = players;
      await resign(c, matchId).expect(200);
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);
      await matchTimeoutService.processTurnTimeout(matchId); // idempotent

      const match = await getMatch(d.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('ACTIVE');
      expect(match.body.state.currentTurnUserId).toBe(b.userId);
      expect(new Date(match.body.turnDeadlineAt).getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect(
        match.body.state.players.map(
          (p: { eliminated: boolean }) => p.eliminated,
        ),
      ).toEqual([true, false, true, false]);

      rng.rolls.push(1);
      await roll(b, matchId).expect(200);
      const next = await getMatch(d.accessToken, matchId).expect(200);
      expect(next.body.state.currentTurnUserId).toBe(d.userId); // skips C
      void a;
    });

    it('a disconnect past the grace period eliminates only that player; an eliminated player leaving later changes nothing', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(3, 'ldisc');
      const [a, b, c] = players;
      await disconnect(matchId, b);
      await matchTimeoutService.sweep();

      const match = await getMatch(a.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('ACTIVE');
      expect(match.body.state.players[1].eliminated).toBe(true);
      const version = match.body.stateVersion;

      await matchTimeoutService.sweep();
      const again = await getMatch(c.accessToken, matchId).expect(200);
      expect(again.body.stateVersion).toBe(version);
      expect(again.body.status).toBe('ACTIVE');
    });
  });

  describe('two-player Ludo keeps the existing match-loss behaviour', () => {
    it('a timeout loses the match', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'l2to');
      const [a, b] = players;
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);
      const match = await getMatch(b.accessToken, matchId).expect(200);
      expect(match.body).toMatchObject({
        status: 'COMPLETED',
        winnerUserId: b.userId,
        terminationReason: 'TURN_TIMEOUT',
        turnDeadlineAt: null,
      });
      void a;
    });

    it('a resignation loses the match; draws cannot be offered', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'l2res');
      const [a, b] = players;
      const offer = await postCommand(a.accessToken, matchId, {
        type: 'DRAW_OFFER',
      }).expect(200);
      expect(offer.body.resultStatus).toBe('REJECTED');
      await resign(a, matchId).expect(200);
      const match = await getMatch(b.accessToken, matchId).expect(200);
      expect(match.body).toMatchObject({
        status: 'COMPLETED',
        winnerUserId: b.userId,
        terminationReason: 'RESIGNATION',
      });
    });
  });

  describe('settlement (unchanged 10% winner fee)', () => {
    it('2 players: the winner gets 90% of a 2-stake pool', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'ls2', '1000');
      const [a, b] = players;
      expect(await wallet(a.userId)).toEqual({
        available: 99000n,
        held: 1000n,
      });
      await placeTokens(matchId, [[56, 56, 56, 53]]);
      rng.rolls.push(3);
      await roll(a, matchId).expect(200);

      const match = await getMatch(b.accessToken, matchId).expect(200);
      expect(match.body).toMatchObject({
        status: 'COMPLETED',
        winnerUserId: a.userId,
      });
      expect(await wallet(a.userId)).toEqual({
        available: 99000n + 1800n,
        held: 0n,
      });
      expect(await wallet(b.userId)).toEqual({ available: 99000n, held: 0n });
      const s = await settlementOf(matchId);
      expect(s).toMatchObject({
        outcome: 'WIN',
        status: 'COMPLETED',
        poolAmountMinor: 2000n,
        platformFeeAmountMinor: 200n,
      });
    });

    it("4 players: a win by play pays 90% of a 4-stake pool; every loser's stake is consumed", async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(4, 'ls4', '1000');
      const [a, b, c, d] = players;
      await placeTokens(matchId, [[56, 56, 56, 53]]);
      rng.rolls.push(3);
      await roll(a, matchId).expect(200);

      expect(await wallet(a.userId)).toEqual({
        available: 99000n + 3600n,
        held: 0n,
      });
      for (const loser of [b, c, d]) {
        expect(await wallet(loser.userId)).toEqual({
          available: 99000n,
          held: 0n,
        });
      }
      const s = await settlementOf(matchId);
      expect(s).toMatchObject({
        outcome: 'WIN',
        poolAmountMinor: 4000n,
        platformFeeAmountMinor: 400n,
      });
      const roles = s.entries.map((e) => e.role).sort();
      expect(roles).toEqual(
        ['LOSER', 'LOSER', 'LOSER', 'PLATFORM_FEE', 'WINNER'].sort(),
      );
    });

    it("3 players: eliminated players' stakes stay in the pool for the last player standing", async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(3, 'ls3', '1000');
      const [a, b, c] = players;
      await resign(b, matchId).expect(200); // eliminated
      expect(await wallet(b.userId)).toEqual({
        available: 99000n,
        held: 1000n,
      });
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId); // A eliminated

      const match = await getMatch(c.accessToken, matchId).expect(200);
      expect(match.body).toMatchObject({
        status: 'COMPLETED',
        winnerUserId: c.userId,
        terminationReason: 'TURN_TIMEOUT',
      });
      expect(await wallet(c.userId)).toEqual({
        available: 99000n + 2700n,
        held: 0n,
      });
      expect(await wallet(a.userId)).toEqual({ available: 99000n, held: 0n });
      expect(await wallet(b.userId)).toEqual({ available: 99000n, held: 0n });
      const s = await settlementOf(matchId);
      expect(s).toMatchObject({
        outcome: 'WIN',
        poolAmountMinor: 3000n,
        platformFeeAmountMinor: 300n,
      });
    });

    it("3 players: when every remaining player disconnects, the match is abandoned and ALL stakes are refunded, including an eliminated player's", async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(3, 'lsab', '1000');
      const [a, b, c] = players;
      await resign(b, matchId).expect(200); // eliminated earlier
      await disconnect(matchId, a);
      await disconnect(matchId, c);
      await matchTimeoutService.sweep();

      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(match).toMatchObject({
        status: 'ABANDONED',
        winnerUserId: null,
        terminationReason: 'ABANDONED_DISCONNECT',
      });
      for (const p of [a, b, c]) {
        expect(await wallet(p.userId)).toEqual({
          available: 100000n,
          held: 0n,
        });
      }
      const s = await settlementOf(matchId);
      expect(s.platformFeeAmountMinor).toBe(0n);
      expect(
        s.entries.filter((e) => e.role === 'REFUND_RECIPIENT'),
      ).toHaveLength(3);
    });

    it('2 players: a disconnect past the grace period loses the match, as before', async () => {
      rng.first = 0;
      const { matchId, players } = await formMatch(2, 'lsdc', '1000');
      const [a, b] = players;
      await disconnect(matchId, b);
      await matchTimeoutService.sweep();

      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(match).toMatchObject({
        status: 'ABANDONED',
        winnerUserId: a.userId,
        terminationReason: 'ABANDONED_DISCONNECT',
      });
      expect(await wallet(a.userId)).toEqual({
        available: 99000n + 1800n,
        held: 0n,
      });
      expect(await wallet(b.userId)).toEqual({ available: 99000n, held: 0n });
    });
  });
});
