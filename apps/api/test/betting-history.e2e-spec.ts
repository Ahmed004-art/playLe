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
import { SettlementService } from '../src/settlement/settlement.service.js';
import { LedgerService } from '../src/ledger/ledger.service.js';

/**
 * Phase 14.4 (ADR-034): `GET /v1/matches/betting-history`. Every match here
 * is played for real through the API, against real PostgreSQL, and settled
 * by the real `SettlementService`; the history's amounts are then checked
 * against the settlement view, the ledger and the wallet itself. Staked
 * matches come from challenges, so no Redis is needed.
 */
// Each test plays and settles real matches; allow for a slow machine.
describe('Betting history (e2e)', { timeout: 30000 }, () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let matchTimeoutService: MatchTimeoutService;
  let settlementService: SettlementService;
  let ledgerService: LedgerService;
  const runId = randomUUID().slice(0, 8);

  interface Player {
    accessToken: string;
    userId: string;
  }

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
    settlementService = moduleFixture.get(SettlementService);
    ledgerService = moduleFixture.get(LedgerService);
  }, 30000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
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
    await prisma.inboxNotification.deleteMany({
      where: { userId: { in: userIds } },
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
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  let counter = 0;
  async function registerUser(label: string): Promise<Player> {
    counter += 1;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: `bh-${label}-${counter}-${runId}@example.com`,
        username:
          `bh${label.slice(0, 4)}${counter}${randomUUID().replace(/-/g, '').slice(0, 8)}`.slice(
            0,
            20,
          ),
        password: 'Passw0rd1',
        dateOfBirth: '2000-01-01',
      })
      .expect(201);
    return { accessToken: res.body.accessToken, userId: res.body.user.id };
  }

  let admin: Player | null = null;
  async function fund(userId: string, amountMinor = '100000'): Promise<void> {
    if (!admin) {
      admin = await registerUser('admin');
      await prisma.user.update({
        where: { id: admin.userId },
        data: { role: 'ADMIN' },
      });
    }
    await request(app.getHttpServer())
      .post(`/api/v1/admin/wallets/${userId}/adjustments`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        direction: 'CREDIT',
        amountMinor,
        reason: 'Test fixture credit for e2e setup',
      })
      .expect(200);
  }

  async function funded(label: string): Promise<Player> {
    const player = await registerUser(label);
    await fund(player.userId);
    return player;
  }

  /** A tic-tac-toe match from an accepted challenge; staked if `stake` given. */
  async function challengeMatch(
    x: Player,
    o: Player,
    stake?: string,
  ): Promise<string> {
    const challenge = await request(app.getHttpServer())
      .post('/api/v1/challenges')
      .set('Authorization', `Bearer ${x.accessToken}`)
      .send({
        gameId: 'tic_tac_toe',
        opponentUserId: o.userId,
        ...(stake ? { stake: { amountMinor: stake, currency: 'SLE' } } : {}),
      })
      .expect(201);
    const accepted = await request(app.getHttpServer())
      .post(`/api/v1/challenges/${challenge.body.id}/accept`)
      .set('Authorization', `Bearer ${o.accessToken}`)
      .expect(200);
    return accepted.body.matchId as string;
  }

  function confirmStake(player: Player, matchId: string) {
    return request(app.getHttpServer())
      .post(`/api/v1/matches/${matchId}/stake/confirm`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .expect(200);
  }

  async function stakedActive(
    x: Player,
    o: Player,
    stake: string,
  ): Promise<string> {
    const matchId = await challengeMatch(x, o, stake);
    await confirmStake(x, matchId);
    await confirmStake(o, matchId);
    return matchId;
  }

  function move(player: Player, matchId: string, cell: number) {
    return request(app.getHttpServer())
      .post(`/api/v1/matches/${matchId}/commands`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({ commandId: randomUUID(), payload: { cell } })
      .expect(200);
  }

  /** x wins along the top row. */
  async function xWins(matchId: string, x: Player, o: Player) {
    for (const [p, cell] of [
      [x, 0],
      [o, 3],
      [x, 1],
      [o, 4],
      [x, 2],
    ] as const) {
      await move(p, matchId, cell);
    }
  }

  async function playDraw(matchId: string, x: Player, o: Player) {
    for (const [p, cell] of [
      [x, 0],
      [o, 1],
      [x, 2],
      [o, 4],
      [x, 3],
      [o, 5],
      [x, 7],
      [o, 6],
      [x, 8],
    ] as const) {
      await move(p, matchId, cell);
    }
  }

  function history(player: Player, query: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get('/api/v1/matches/betting-history')
      .query(query)
      .set('Authorization', `Bearer ${player.accessToken}`);
  }

  /** A history item as JSON (`financial` is null for free play). */
  interface HistoryItem {
    id: string;
    status: string;
    outcome: string;
    winnerUserId: string | null;
    financial: Record<string, string | boolean | null>;
  }

  async function itemFor(player: Player, matchId: string) {
    const res = await history(player).expect(200);
    const items = res.body.items as HistoryItem[];
    const item = items.find((i) => i.id === matchId);
    expect(item).toBeDefined();
    return item as HistoryItem;
  }

  /** The net change the ledger itself recorded for this player and match. */
  async function ledgerNet(userId: string, matchId: string): Promise<bigint> {
    const stake = await prisma.matchStake.findUniqueOrThrow({
      where: { matchId },
    });
    const entries = await prisma.ledgerEntry.findMany({
      where: { userId, relatedMatchStakeId: stake.id },
    });
    return entries.reduce(
      (sum, e) => sum + e.availableDeltaMinor + e.heldDeltaMinor,
      0n,
    );
  }

  async function totalBalance(userId: string): Promise<bigint> {
    const w = await prisma.wallet.findUniqueOrThrow({ where: { userId } });
    return w.availableBalanceMinor + w.heldBalanceMinor;
  }

  describe('financial accuracy', () => {
    it('a win and a loss match the settlement, the ledger and the wallets (Le10 each: pool Le20, fee Le2, payout Le18)', async () => {
      const x = await funded('winx');
      const o = await funded('wino');
      const beforeX = await totalBalance(x.userId);
      const beforeO = await totalBalance(o.userId);

      const matchId = await stakedActive(x, o, '1000');
      await xWins(matchId, x, o);

      const win = await itemFor(x, matchId);
      expect(win.outcome).toBe('WIN');
      expect(win.status).toBe('COMPLETED');
      expect(win.winnerUserId).toBe(x.userId);
      expect(win.financial).toMatchObject({
        currency: 'SLE',
        stakeAmountMinor: '1000',
        stakeStatus: 'SETTLED',
        stakeHeld: true,
        settlementStatus: 'COMPLETED',
        settlementOutcome: 'WIN',
        poolAmountMinor: '2000',
        platformFeeAmountMinor: '200',
        payoutAmountMinor: '1800',
        netAmountMinor: '800',
      });
      expect(win.financial.settledAt).not.toBeNull();

      const loss = await itemFor(o, matchId);
      expect(loss.outcome).toBe('LOSS');
      expect(loss.financial).toMatchObject({
        stakeAmountMinor: '1000',
        poolAmountMinor: '2000',
        platformFeeAmountMinor: '200',
        payoutAmountMinor: '0',
        netAmountMinor: '-1000',
      });

      // The same numbers as the existing financial view...
      const view = await request(app.getHttpServer())
        .get(`/api/v1/matches/${matchId}/financial`)
        .set('Authorization', `Bearer ${x.accessToken}`)
        .expect(200);
      expect(view.body.settlement.poolAmountMinor).toBe(
        win.financial.poolAmountMinor,
      );
      expect(view.body.settlement.platformFeeAmountMinor).toBe(
        win.financial.platformFeeAmountMinor,
      );
      const mine = view.body.settlement.entries.find(
        (e: { userId: string }) => e.userId === x.userId,
      );
      expect(mine.availableDeltaMinor).toBe(win.financial.payoutAmountMinor);

      // ...as the ledger...
      expect((await ledgerNet(x.userId, matchId)).toString()).toBe('800');
      expect((await ledgerNet(o.userId, matchId)).toString()).toBe('-1000');

      // ...and as the wallets.
      expect(await totalBalance(x.userId)).toBe(beforeX + 800n);
      expect(await totalBalance(o.userId)).toBe(beforeO - 1000n);
    });

    it('a draw returns each stake: net zero and no fee', async () => {
      const x = await funded('drawx');
      const o = await funded('drawo');
      const matchId = await stakedActive(x, o, '500');
      await playDraw(matchId, x, o);

      for (const player of [x, o]) {
        const item = await itemFor(player, matchId);
        expect(item.outcome).toBe('DRAW');
        expect(item.financial).toMatchObject({
          settlementOutcome: 'DRAW',
          poolAmountMinor: '1000',
          platformFeeAmountMinor: '0',
          payoutAmountMinor: '500',
          netAmountMinor: '0',
        });
        expect(await ledgerNet(player.userId, matchId)).toBe(0n);
      }
    });

    it('a stake-commit timeout is a refund for the player who paid and "nothing charged" for the one who did not', async () => {
      const x = await funded('refx');
      const o = await funded('refo');
      const beforeX = await totalBalance(x.userId);
      const matchId = await challengeMatch(x, o, '750');
      await confirmStake(x, matchId);

      await prisma.match.update({
        where: { id: matchId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await matchTimeoutService.sweep();

      const refund = await itemFor(x, matchId);
      expect(refund.status).toBe('CANCELLED');
      expect(refund.outcome).toBe('REFUND');
      expect(refund.financial).toMatchObject({
        stakeStatus: 'REFUNDED',
        stakeHeld: true,
        settlementOutcome: 'CANCELLED',
        platformFeeAmountMinor: '0',
        payoutAmountMinor: '750',
        netAmountMinor: '0',
      });
      expect(await totalBalance(x.userId)).toBe(beforeX);

      const notCharged = await itemFor(o, matchId);
      expect(notCharged.outcome).toBe('CANCELLED');
      expect(notCharged.financial).toMatchObject({
        stakeHeld: false,
        payoutAmountMinor: '0',
        netAmountMinor: '0',
      });
    });

    it('a disconnect forfeit is a win only because settlement paid it as one', async () => {
      const x = await funded('ffx');
      const o = await funded('ffo');
      const matchId = await stakedActive(x, o, '600');
      await prisma.matchPlayer.updateMany({
        where: { matchId, userId: o.userId },
        data: { disconnectedAt: new Date(Date.now() - 60_000) },
      });
      await matchTimeoutService.sweep();

      const item = await itemFor(x, matchId);
      expect(item.status).toBe('ABANDONED');
      expect(item.outcome).toBe('WIN');
      expect(item.financial).toMatchObject({
        poolAmountMinor: '1200',
        platformFeeAmountMinor: '120',
        payoutAmountMinor: '1080',
        netAmountMinor: '480',
      });
      expect((await itemFor(o, matchId)).outcome).toBe('LOSS');
    });
  });

  describe('incomplete and non-staked records', () => {
    it('a staked match awaiting stakes or in play is pending, with no invented amounts', async () => {
      // A player can only be in one open match at a time, so two pairs.
      const x = await funded('penx');
      const o = await funded('peno');
      const y = await funded('peny');
      const z = await funded('penz');
      const waiting = await challengeMatch(x, o, '400');
      // Keep the background sweep from cancelling it mid-test.
      await prisma.match.update({
        where: { id: waiting },
        data: { expiresAt: new Date(Date.now() + 3_600_000) },
      });
      const active = await stakedActive(y, z, '300');

      const w = await itemFor(x, waiting);
      expect(w.status).toBe('WAITING');
      expect(w.outcome).toBe('PENDING');
      expect(w.financial).toMatchObject({
        stakeAmountMinor: '400',
        stakeStatus: 'PENDING',
        stakeHeld: false,
        settlementStatus: null,
        poolAmountMinor: null,
        platformFeeAmountMinor: null,
        payoutAmountMinor: null,
        netAmountMinor: null,
      });

      const a = await itemFor(y, active);
      expect(a.status).toBe('ACTIVE');
      expect(a.outcome).toBe('PENDING');
      expect(a.financial).toMatchObject({
        stakeStatus: 'ACTIVE',
        stakeHeld: true,
        payoutAmountMinor: null,
        netAmountMinor: null,
      });
    });

    it('a finished match whose settlement has not run yet is pending, not a win - then a win once settled', async () => {
      const x = await funded('lagx');
      const o = await funded('lago');
      const matchId = await stakedActive(x, o, '1000');

      // Settlement is down when the game ends (in production the recovery
      // sweep settles it later): the game result exists, the money does not.
      // Every call fails until restored, so the background sweep cannot
      // settle it under the assertions.
      vi.spyOn(settlementService, 'settle').mockRejectedValue(
        new Error('simulated settlement outage'),
      );
      await xWins(matchId, x, o);

      const before = await itemFor(x, matchId);
      expect(before.status).toBe('COMPLETED');
      expect(before.winnerUserId).toBe(x.userId);
      expect(before.outcome).toBe('PENDING');
      expect(before.financial.payoutAmountMinor).toBeNull();
      expect(before.financial.netAmountMinor).toBeNull();

      vi.restoreAllMocks();
      await settlementService.settle(matchId);

      const after = await itemFor(x, matchId);
      expect(after.outcome).toBe('WIN');
      expect(after.financial.netAmountMinor).toBe('800');
    });

    it('a failed settlement stays pending and shows the failed state', async () => {
      const x = await funded('failx');
      const o = await funded('failo');
      const matchId = await stakedActive(x, o, '1000');

      // Stakes are held; from here every ledger write fails until restored,
      // so neither this settlement nor a background retry can complete.
      vi.spyOn(ledgerService, 'applyEntry').mockRejectedValue(
        new Error('simulated ledger failure'),
      );
      await xWins(matchId, x, o);

      const item = await itemFor(x, matchId);
      expect(item.outcome).toBe('PENDING');
      expect(item.financial).toMatchObject({
        stakeStatus: 'FAILED',
        settlementStatus: null,
        payoutAmountMinor: null,
        netAmountMinor: null,
      });
    });

    it('a free match is listed as free once finished, and not while in progress', async () => {
      const x = await registerUser('freex');
      const o = await registerUser('freeo');
      const matchId = await challengeMatch(x, o);

      const inPlay = await history(x).expect(200);
      expect(inPlay.body.items).toEqual([]);

      await xWins(matchId, x, o);
      const item = await itemFor(x, matchId);
      expect(item.outcome).toBe('FREE');
      expect(item.financial).toBeNull();
      // The game result is still there to show, separately from money.
      expect(item.winnerUserId).toBe(x.userId);
    });
  });

  describe('filters and pagination', () => {
    let p: Player;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      p = await funded('filt');
      const a = await funded('filta');
      ids.win = await stakedActive(p, a, '1000');
      await xWins(ids.win, p, a);
      ids.loss = await stakedActive(a, p, '1000');
      await xWins(ids.loss, a, p);
      ids.draw = await stakedActive(p, a, '1000');
      await playDraw(ids.draw, p, a);
      ids.refund = await challengeMatch(p, a, '1000');
      await confirmStake(p, ids.refund);
      await prisma.match.update({
        where: { id: ids.refund },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await matchTimeoutService.sweep();
      ids.free = await challengeMatch(p, a);
      await xWins(ids.free, p, a);
      ids.pending = await stakedActive(p, a, '1000');
      // Date the win a year back, for the date filter.
      await prisma.match.update({
        where: { id: ids.win },
        data: { createdAt: new Date('2025-06-15T12:00:00Z') },
      });
    }, 120000);

    async function listIds(query: Record<string, string> = {}) {
      const res = await history(p, query).expect(200);
      return (res.body.items as { id: string }[]).map((i) => i.id);
    }

    it('lists every finished or staked match, newest first', async () => {
      expect(await listIds()).toEqual([
        ids.pending,
        ids.free,
        ids.refund,
        ids.draw,
        ids.loss,
        ids.win,
      ]);
    });

    it.each([
      ['WIN', 'win'],
      ['LOSS', 'loss'],
      ['DRAW', 'draw'],
      ['REFUND', 'refund'],
      ['FREE', 'free'],
      ['PENDING', 'pending'],
    ])('outcome=%s returns exactly that match', async (outcome, key) => {
      const res = await history(p, { outcome }).expect(200);
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
        ids[key],
      ]);
      expect(res.body.items[0].outcome).toBe(outcome);
    });

    it('outcome=CANCELLED returns none for a player whose stake was taken', async () => {
      expect(await listIds({ outcome: 'CANCELLED' })).toEqual([]);
    });

    it('filters by game', async () => {
      expect(await listIds({ gameId: 'tic_tac_toe' })).toHaveLength(6);
      expect(await listIds({ gameId: 'checkers' })).toEqual([]);
    });

    it('filters by date', async () => {
      expect(
        await listIds({
          from: '2025-06-01T00:00:00.000Z',
          to: '2025-06-30T23:59:59.999Z',
        }),
      ).toEqual([ids.win]);
      expect(await listIds({ from: '2026-01-01T00:00:00.000Z' })).not.toContain(
        ids.win,
      );
      expect(await listIds({ to: '2025-12-31T23:59:59.999Z' })).toEqual([
        ids.win,
      ]);
    });

    it('combines filters', async () => {
      expect(
        await listIds({ outcome: 'WIN', from: '2026-01-01T00:00:00.000Z' }),
      ).toEqual([]);
    });

    it('pages with a cursor, without gaps or repeats', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: Record<string, string> = { limit: '2' };
        if (cursor) query.cursor = cursor;
        const res = await history(p, query).expect(200);
        const items = res.body.items as { id: string }[];
        expect(items.length).toBeLessThanOrEqual(2);
        seen.push(...items.map((i) => i.id));
        cursor = res.body.nextCursor as string | null;
      } while (cursor);
      expect(seen).toEqual(await listIds());
    });

    it('rejects invalid filters', async () => {
      await history(p, { outcome: 'JACKPOT' }).expect(400);
      await history(p, { outcome: 'UNRESOLVED' }).expect(400);
      await history(p, { from: 'not-a-date' }).expect(400);
      await history(p, { gameId: 'Bad Game!' }).expect(400);
      await history(p, {
        from: '2026-02-01T00:00:00.000Z',
        to: '2026-01-01T00:00:00.000Z',
      }).expect(400);
    });

    it('names opponents with the same identity rules as match history', async () => {
      const res = await history(p, { outcome: 'WIN' }).expect(200);
      const players = res.body.items[0].players;
      expect(players).toHaveLength(2);
      for (const player of players) {
        expect(typeof player.username).toBe('string');
      }
    });
  });

  describe('authorization', () => {
    it('requires authentication', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/matches/betting-history')
        .expect(401);
    });

    it("never shows another player's matches, and cannot be pointed at another user", async () => {
      const x = await funded('authx');
      const o = await funded('autho');
      const outsider = await registerUser('outsider');
      const matchId = await stakedActive(x, o, '1000');
      await xWins(matchId, x, o);

      const res = await history(outsider).expect(200);
      expect(res.body.items).toEqual([]);

      // No parameter can choose whose history is read.
      await history(outsider, { userId: x.userId }).expect(400);

      // Filters never widen the scope beyond the caller's own matches.
      for (const outcome of ['WIN', 'LOSS', 'PENDING', 'FREE']) {
        const filtered = await history(outsider, { outcome }).expect(200);
        expect(filtered.body.items).toEqual([]);
      }

      // Another player's match id as a cursor reveals nothing either.
      const viaCursor = await history(outsider, { cursor: matchId });
      expect(viaCursor.status).not.toBe(500);
      if (viaCursor.status === 200) {
        expect(viaCursor.body.items).toEqual([]);
      }
    });

    it("only ever includes the caller's own settlement figures", async () => {
      const x = await funded('ownx');
      const o = await funded('owno');
      const matchId = await stakedActive(x, o, '1000');
      await xWins(matchId, x, o);

      const body = JSON.stringify((await itemFor(o, matchId)).financial);
      // The loser's item carries nothing of the winner's payout.
      expect(body).not.toContain('1800');
      expect(body).not.toContain('"800"');
    });

    it('the existing per-match routes still work beside the new one', async () => {
      const x = await registerUser('routex');
      const o = await registerUser('routeo');
      const matchId = await challengeMatch(x, o);
      const res = await request(app.getHttpServer())
        .get(`/api/v1/matches/${matchId}`)
        .set('Authorization', `Bearer ${x.accessToken}`)
        .expect(200);
      expect(res.body.id).toBe(matchId);
    });
  });
});
