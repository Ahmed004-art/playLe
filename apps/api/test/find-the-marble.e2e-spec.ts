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
import type { FindTheMarbleState } from '../src/games/find-the-marble/find-the-marble.types.js';

/**
 * Find the Marble against the real API and PostgreSQL (ADR-029): the hider's
 * cup never reaches the seeker or the match room before the guess resolves
 * the round; early finish, sudden death and draws; turn timeouts, resignation
 * and settlement through the unchanged pipeline.
 */
const GAME = 'find_the_marble';

type TestUser = { accessToken: string; userId: string };

describe('Find the Marble (e2e)', () => {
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

  const hide = (user: TestUser, matchId: string, cup: unknown) =>
    postCommand(user.accessToken, matchId, { payload: { hide: cup } });
  const guess = (user: TestUser, matchId: string, cup: unknown) =>
    postCommand(user.accessToken, matchId, { payload: { guess: cup } });

  function getMatch(accessToken: string, matchId: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/matches/${matchId}`)
      .set('Authorization', `Bearer ${accessToken}`);
  }

  async function dbState(matchId: string): Promise<FindTheMarbleState> {
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
    });
    return match.state as unknown as FindTheMarbleState;
  }

  /** One round: the hider hides, then the seeker guesses. */
  async function round(
    matchId: string,
    seeker: TestUser,
    hider: TestUser,
    hiddenCup: number,
    guessedCup: number,
  ) {
    const h = await hide(hider, matchId, hiddenCup).expect(200);
    expect(h.body.resultStatus).toBe('ACCEPTED');
    const g = await guess(seeker, matchId, guessedCup).expect(200);
    expect(g.body.resultStatus).toBe('ACCEPTED');
  }

  /** Rounds alternately sought by `first` then `second`; `true` = found. */
  async function play(
    matchId: string,
    first: TestUser,
    second: TestUser,
    outcomes: boolean[],
  ) {
    for (let i = 0; i < outcomes.length; i++) {
      const [seeker, hider] = i % 2 === 0 ? [first, second] : [second, first];
      await round(matchId, seeker, hider, 2, outcomes[i] ? 2 : 3);
    }
  }

  describe('catalog availability', () => {
    it('ships disabled, with a 30s turn clock', async () => {
      expect(seededEnabled).toBe(false);
      const game = await prisma.game.findUniqueOrThrow({ where: { id: GAME } });
      expect(game.turnTimeoutSeconds).toBe(30);
      expect(game.minPlayers).toBe(2);
      expect(game.maxPlayers).toBe(2);
    });

    it('cannot be challenged or matchmade while disabled', async () => {
      await prisma.game.update({
        where: { id: GAME },
        data: { enabled: false },
      });
      try {
        const x = await registerUser('mdisx');
        const o = await registerUser('mdiso');
        const challenge = await request(app.getHttpServer())
          .post('/api/v1/challenges')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .send({ gameId: GAME, opponentUserId: o.userId });
        expect(challenge.status).toBeGreaterThanOrEqual(400);
        const queue = await request(app.getHttpServer())
          .post('/api/v1/matchmaking/join')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .send({ gameId: GAME });
        expect(queue.status).toBeGreaterThanOrEqual(400);
        const games = await request(app.getHttpServer())
          .get('/api/v1/games')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .expect(200);
        expect(JSON.stringify(games.body)).not.toContain(GAME);
      } finally {
        await prisma.game.update({
          where: { id: GAME },
          data: { enabled: true },
        });
      }
    });
  });

  describe('hidden marble', () => {
    it('reaches the hider only, never the seeker or the room, until the guess resolves the round', async () => {
      const { matchId, x, o } = await createActiveMatch('mhidden');
      const emitter = app.get(RealtimeEmitterService);
      const pushes: unknown[] = [];
      const spy = vi
        .spyOn(emitter, 'emitToMatch')
        .mockImplementation((id, event, payload) => {
          if (id === matchId) pushes.push({ event, payload });
        });
      try {
        const hid = await hide(o, matchId, 3).expect(200);
        expect(JSON.stringify(hid.body)).not.toContain('"pendingCup"');
        expect((await dbState(matchId)).pendingCup).toBe(3);

        const seekerView = await getMatch(x.accessToken, matchId).expect(200);
        expect(seekerView.body.state).toMatchObject({
          seekerUserId: x.userId,
          hiderUserId: o.userId,
          hiderHasChosen: true,
          roundNumber: 1,
        });
        expect(seekerView.body.state).not.toHaveProperty('pendingCup');

        const list = await request(app.getHttpServer())
          .get('/api/v1/matches')
          .set('Authorization', `Bearer ${x.accessToken}`)
          .expect(200);
        expect(JSON.stringify(list.body)).not.toContain('pendingCup');

        expect(pushes.length).toBeGreaterThan(0);
        expect(JSON.stringify(pushes)).not.toContain('pendingCup');

        const hiderView = await getMatch(o.accessToken, matchId).expect(200);
        expect(hiderView.body.state.pendingCup).toBe(3);

        // A wrong guess, now public with both choices.
        await guess(x, matchId, 1).expect(200);
        const after = await getMatch(x.accessToken, matchId).expect(200);
        expect(after.body.state.rounds[0]).toMatchObject({
          seekerUserId: x.userId,
          hiddenCup: 3,
          guessedCup: 1,
          found: false,
        });
        expect(after.body.state.points).toEqual([0, 0]);
        expect(after.body.state.hiderHasChosen).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('rules', () => {
    it('makes the hider choose first, and rejects wrong choices without changing anything', async () => {
      const { matchId, x, o } = await createActiveMatch('mrules');

      expect((await guess(x, matchId, 1).expect(200)).body.resultStatus).toBe(
        'REJECTED',
      );
      for (const bad of [0, 4, '2', 1.5, null]) {
        expect(
          (await hide(o, matchId, bad).expect(200)).body.resultStatus,
        ).toBe('REJECTED');
      }
      expect((await guess(o, matchId, 1).expect(200)).body.resultStatus).toBe(
        'REJECTED',
      );
      expect((await dbState(matchId)).pendingCup).toBeNull();

      const stranger = await registerUser('mstranger');
      await hide(stranger, matchId, 1).expect(404);
    });

    it('scores a find and swaps roles', async () => {
      const { matchId, x, o } = await createActiveMatch('mfind');
      await round(matchId, x, o, 1, 1);
      const match = await getMatch(o.accessToken, matchId).expect(200);
      expect(match.body.state.points).toEqual([1, 0]);
      expect(match.body.state).toMatchObject({
        seekerUserId: o.userId,
        hiderUserId: x.userId,
        roundNumber: 2,
      });
    });

    it('ends once one side cannot be caught', async () => {
      const { matchId, x, o } = await createActiveMatch('mearly');
      await play(matchId, x, o, [true, false, true, false, true, false, true]);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('COMPLETED');
      expect(match.body.winnerUserId).toBe(x.userId);
      expect(match.body.turnDeadlineAt).toBeNull();
      expect(match.body.state.rounds).toHaveLength(7);
      const late = await hide(o, matchId, 1).expect(200);
      expect(late.body.resultStatus).toBe('REJECTED');
    });

    it('goes to sudden death when level after 12, and a split pair decides it', async () => {
      const { matchId, x, o } = await createActiveMatch('msudden');
      await play(matchId, x, o, Array<boolean>(12).fill(false));
      const level = await getMatch(x.accessToken, matchId).expect(200);
      expect(level.body.state).toMatchObject({
        roundNumber: 13,
        inSuddenDeath: true,
      });

      await round(matchId, x, o, 1, 2); // x misses
      await round(matchId, o, x, 1, 1); // o finds
      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.status).toBe('COMPLETED');
      expect(match.body.winnerUserId).toBe(o.userId);
      expect(match.body.state.points).toEqual([0, 1]);
    });

    it('lets a player resign, and refuses a draw offer', async () => {
      const { matchId, x, o } = await createActiveMatch('mresign');
      const offer = await postCommand(x.accessToken, matchId, {
        type: 'DRAW_OFFER',
      }).expect(200);
      expect(offer.body.resultStatus).toBe('REJECTED');

      await postCommand(x.accessToken, matchId, { type: 'RESIGN' }).expect(200);
      const match = await getMatch(o.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(o.userId);
      expect(match.body.terminationReason).toBe('RESIGNATION');
    });
  });

  describe('turn timeout (forfeit)', () => {
    const expire = (matchId: string) =>
      prisma.match.update({
        where: { id: matchId },
        data: { turnDeadlineAt: new Date(Date.now() - 1000) },
      });

    it('a hider who does not hide forfeits, idempotently', async () => {
      const { matchId, x } = await createActiveMatch('mtohide');
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(x.userId);
      expect(match.body.terminationReason).toBe('TURN_TIMEOUT');
    });

    it('a seeker who does not guess after the marble is hidden forfeits', async () => {
      const { matchId, x, o } = await createActiveMatch('mtoseek');
      await hide(o, matchId, 2).expect(200);
      await expire(matchId);
      await matchTimeoutService.processTurnTimeout(matchId);

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.winnerUserId).toBe(o.userId);
      expect(match.body.terminationReason).toBe('TURN_TIMEOUT');
      // The marble's position is not revealed by the forfeit.
      expect(match.body.state).not.toHaveProperty('pendingCup');
    });
  });

  describe('staked matches (unchanged settlement)', () => {
    it('settles a win through the unchanged 10% fee math', async () => {
      const { matchId, x, o } = await createStakedMatch('mwin', '1000');
      await play(matchId, x, o, [true, false, true, false, true, false, true]);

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
      const { matchId, x, o } = await createStakedMatch('mdraw', '1000');
      await play(matchId, x, o, Array<boolean>(22).fill(false));

      const match = await getMatch(x.accessToken, matchId).expect(200);
      expect(match.body.resultIsDraw).toBe(true);
      expect(match.body.state.rounds).toHaveLength(22);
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
