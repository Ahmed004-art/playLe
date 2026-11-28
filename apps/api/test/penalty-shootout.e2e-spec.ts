import { randomUUID } from 'node:crypto';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MatchTimeoutService } from '../src/matches/match-timeout.service.js';
import { RealtimeEmitterService } from '../src/realtime/realtime-emitter.service.js';
import type { PenaltyShootoutState } from '../src/games/penalty-shootout/penalty-shootout.types.js';

/**
 * Penalty Shootout against the real API and PostgreSQL (ADR-027): the
 * goalkeeper's hidden choice never reaches the kicker or the match room before
 * the kick is resolved; regulation, sudden death and draws; turn timeouts,
 * resignation and settlement through the unchanged pipeline.
 */
const GAME = 'penalty_shootout';

type TestUser = { accessToken: string; userId: string };

describe('Penalty Shootout (e2e)', () => {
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
    }).compile();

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

  async function availableBalance(userId: string): Promise<bigint> {
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId } });
    return wallet.availableBalanceMinor;
  }

  /** Creates an ACTIVE match (challenger = seat 0 = x, who kicks first). */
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

  async function createStakedMatch(
    labelPrefix: string,
    stakeAmountMinor: string,
  ): Promise<{ matchId: string; x: TestUser; o: TestUser }> {
    const x = await registerUser(`${labelPrefix}x`);
    const o = await registerUser(`${labelPrefix}o`);
    const admin = await registerUser(`${labelPrefix}a`);
    await makeAdmin(admin.userId);
    await creditViaAdmin(admin.accessToken, x.userId, '100000');
    await creditViaAdmin(admin.accessToken, o.userId, '100000');

    const challenge = await request(app.getHttpServer())
      .post('/api/v1/challenges')
      .set('Authorization', `Bearer ${x.accessToken}`)
      .send({
        gameId: GAME,
        opponentUserId: o.userId,
        stake: { amountMinor: stakeAmountMinor, currency: 'SLE' },
      })
      .expect(201);

    const accepted = await request(app.getHttpServer())
      .post(`/api/v1/challenges/${challenge.body.id}/accept`)
      .set('Authorization', `Bearer ${o.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/matches/${accepted.body.matchId}/stake/confirm`)
      .set('Authorization', `Bearer ${x.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/matches/${accepted.body.matchId}/stake/confirm`)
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

  const choose = (user: TestUser, matchId: string, direction: string) =>
    postCommand(user.accessToken, matchId, { payload: { direction } });

  function getMatch(accessToken: string, matchId: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/matches/${matchId}`)
      .set('Authorization', `Bearer ${accessToken}`);
  }

  async function dbState(matchId: string): Promise<PenaltyShootoutState> {
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
    });
    return match.state as unknown as PenaltyShootoutState;
  }

  /** One kick: the keeper dives, then the kicker shoots. */
  async function kick(
    matchId: string,
    kicker: TestUser,
    keeper: TestUser,
    shot: string,
    dive: string,
  ) {
    const d = await choose(keeper, matchId, dive).expect(200);
    expect(d.body.resultStatus).toBe('ACCEPTED');
    const s = await choose(kicker, matchId, shot).expect(200);
    expect(s.body.resultStatus).toBe('ACCEPTED');
  }

  /**
   * Plays kicks alternately `first` then `second`; `true` is a goal, `false`
   * a save.
   */
  async function play(
    matchId: string,
    first: TestUser,
    second: TestUser,
    outcomes: boolean[],
  ) {
    for (let i = 0; i < outcomes.length; i++) {
      const [kicker, keeper] = i % 2 === 0 ? [first, second] : [second, first];
      await kick(
        matchId,
        kicker,
        keeper,
        'LEFT',
        outcomes[i] ? 'RIGHT' : 'LEFT',
      );
    }
  }

  describe('catalog availability', () => {
    it('ships disabled, with a 30s turn clock', async () => {
      expect(seededEnabled).toBe(false);
      const game = await prisma.game.findUniqueOrThrow({ where: { id: GAME } });
      expect(game.turnTimeoutSeconds).toBe(30);
    });

    it('cannot be challenged while disabled', async () => {
      await prisma.game.update({
        where: { id: GAME },
        data: { enabled: false },
      });
      try {
        const x = await registerUser('pdisx');
        const o = await registerUser('pdiso');
        const res = await request(app.getHttpServer())
          .post('/api/v1/challenges')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .send({ gameId: GAME, opponentUserId: o.userId });
        expect(res.status).toBeGreaterThanOrEqual(400);
      } finally {
        await prisma.game.update({
          where: { id: GAME },
          data: { enabled: true },
        });
      }
    });
  });

  describe('hidden goalkeeper choice', () => {
    it('is shown to the keeper, but not to the kicker or the match room, until the kick is resolved', async () => {
      const { matchId, x, o } = await createActiveMatch('phidden');
      const emitter = app.get(RealtimeEmitterService);
      const pushes: unknown[] = [];
      const spy = vi
        .spyOn(emitter, 'emitToMatch')
        .mockImplementation((id, event, payload) => {
          if (id === matchId) pushes.push({ event, payload });
        });
      try {
        // o is in goal for kick 1 and chooses first.
        const before = await getMatch(x.accessToken, matchId).expect(200);
        expect(before.body.state).toMatchObject({
          kickerUserId: x.userId,
          keeperUserId: o.userId,
          keeperHasChosen: false,
        });

        await choose(o, matchId, 'RIGHT').expect(200);
        expect((await dbState(matchId)).pendingDive).toBe('RIGHT');

        const kickerView = await getMatch(x.accessToken, matchId).expect(200);
        expect(kickerView.body.state.keeperHasChosen).toBe(true);
        expect(kickerView.body.state).not.toHaveProperty('pendingDive');
        expect(JSON.stringify(kickerView.body)).not.toContain('RIGHT');

        const list = await request(app.getHttpServer())
          .get('/api/v1/matches')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .expect(200);
        expect(JSON.stringify(list.body)).not.toContain('RIGHT');

        expect(pushes.length).toBeGreaterThan(0);
        expect(JSON.stringify(pushes)).not.toContain('RIGHT');

        const keeperView = await getMatch(o.accessToken, matchId).expect(200);
        expect(keeperView.body.state.pendingDive).toBe('RIGHT');

        // x shoots left: a goal, and now both choices are public.
        await choose(x, matchId, 'LEFT').expect(200);
        const after = await getMatch(x.accessToken, matchId).expect(200);
        expect(after.body.state.kicks[0]).toMatchObject({
          kickerUserId: x.userId,
          shot: 'LEFT',
          dive: 'RIGHT',
          scored: true,
        });
        expect(after.body.state.goals).toEqual([1, 0]);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('rules', () => {
    it('makes the keeper choose first, and rejects bad moves without changing anything', async () => {
      const { matchId, x, o } = await createActiveMatch('prules');

      const early = await choose(x, matchId, 'LEFT').expect(200);
      expect(early.body.resultStatus).toBe('REJECTED');
      const bad = await choose(o, matchId, 'UP').expect(200);
      expect(bad.body.resultStatus).toBe('REJECTED');
      expect((await dbState(matchId)).pendingDive).toBeNull();

      const stranger = await registerUser('pstranger');
      await choose(stranger, matchId, 'LEFT').expect(404);
    });

    it('a save when the keeper guesses the shot; roles swap each kick', async () => {
      const { matchId, x, o } = await createActiveMatch('psave');
      await kick(matchId, x, o, 'CENTER', 'CENTER');
      await kick(matchId, o, x, 'LEFT', 'RIGHT');

      const state = await dbState(matchId);
      expect(state.kicks.map((k) => [k.kickerUserId, k.scored])).toEqual([
        [x.userId, false],
        [o.userId, true],
      ]);
      expect(state.goals).toEqual([0, 1]);
    });

    it('ends once one side cannot be caught, with no further moves accepted', async () => {
      const { matchId, x, o } = await createActiveMatch('pearly');
      await play(matchId, x, o, [true, false, true, false, true, false]);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('COMPLETED');
      expect(match.body.winnerUserId).toBe(x.userId);
      expect(match.body.turnDeadlineAt).toBeNull();
      expect(match.body.state.kicks).toHaveLength(6);

      const late = await choose(x, matchId, 'LEFT').expect(200);
      expect(late.body.resultStatus).toBe('REJECTED');
    });

    it('goes to sudden death and is decided after a full pair', async () => {
      const { matchId, x, o } = await createActiveMatch('psudden');
      await play(matchId, x, o, [...Array<boolean>(10).fill(true), true]);
      const mid = await getMatch(x.accessToken, matchId).expect(200);
      expect(mid.body.status).toBe('ACTIVE');

      // Kick 12 is o's: a save ends it, 6-5 to x.
      await kick(matchId, o, x, 'LEFT', 'LEFT');
      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('COMPLETED');
      expect(match.body.winnerUserId).toBe(x.userId);
      expect(match.body.state.goals).toEqual([6, 5]);
    });

    it('lets a player resign: the opponent wins with RESIGNATION', async () => {
      const { matchId, x, o } = await createActiveMatch('presign');
      await postCommand(x.accessToken, matchId, { type: 'RESIGN' }).expect(200);

      const match = await getMatch(o.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(o.userId);
      expect(match.body.terminationReason).toBe('RESIGNATION');
    });

    it('refuses a draw offer: draws come only from the rules', async () => {
      const { matchId, x } = await createActiveMatch('pnooffer');
      const offer = await postCommand(x.accessToken, matchId, {
        type: 'DRAW_OFFER',
      }).expect(200);
      expect(offer.body.resultStatus).toBe('REJECTED');
    });
  });

  describe('turn timeout (forfeit)', () => {
    const expire = (matchId: string) =>
      prisma.match.update({
        where: { id: matchId },
        data: { turnDeadlineAt: new Date(Date.now() - 1000) },
      });

    it('a keeper who does not choose forfeits, idempotently', async () => {
      const { matchId, x, o } = await createActiveMatch('ptokeeper');
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(x.userId);
      expect(match.body.terminationReason).toBe('TURN_TIMEOUT');
      expect(o.userId).not.toBe(match.body.winnerUserId);
    });

    it('a kicker who does not choose after the keeper did forfeits', async () => {
      const { matchId, x, o } = await createActiveMatch('ptokicker');
      await choose(o, matchId, 'LEFT').expect(200);
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(o.userId);
      expect(match.body.terminationReason).toBe('TURN_TIMEOUT');
    });
  });

  describe('staked matches (unchanged settlement)', () => {
    it('settles a win through the unchanged 10% fee math', async () => {
      const { matchId, x, o } = await createStakedMatch('pwin', '1000');
      await play(matchId, x, o, [true, false, true, false, true, false]);

      // Pool 2000, fee 200, winner gets 1800.
      expect(await availableBalance(x.userId)).toBe(99000n + 1800n);
      expect(await availableBalance(o.userId)).toBe(99000n);
      const stake = await prisma.matchStake.findUniqueOrThrow({
        where: { matchId },
        include: { settlement: true },
      });
      expect(stake.settlement?.outcome).toBe('WIN');
      expect(stake.settlement?.platformFeeAmountMinor).toBe(200n);
    });

    it('refunds both stakes with no fee after five level sudden-death pairs', async () => {
      const { matchId, x, o } = await createStakedMatch('pdraw', '1000');
      await play(matchId, x, o, Array<boolean>(20).fill(true));

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('COMPLETED');
      expect(match.body.resultIsDraw).toBe(true);
      expect(await availableBalance(x.userId)).toBe(100000n);
      expect(await availableBalance(o.userId)).toBe(100000n);
      const stake = await prisma.matchStake.findUniqueOrThrow({
        where: { matchId },
        include: { settlement: true },
      });
      expect(stake.settlement?.outcome).toBe('DRAW');
      expect(stake.settlement?.platformFeeAmountMinor).toBe(0n);
    });
  });
});
