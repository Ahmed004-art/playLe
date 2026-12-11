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
import { SYSTEM_ACCOUNT_USER_ID } from '../src/system-account/system-account.constants.js';
import { MAX_REPORTS_PER_DAY } from '../src/reports/reports.service.js';
import { SOCIAL_LOCK_BUSY_MESSAGE } from '../src/common/social-lock-timeout.js';
import {
  RACE_TEST_TIMEOUT_MS,
  holdTransaction,
  releaseAndSettle,
  waitForBackendBlockedBy,
} from './pg-locks.js';

/**
 * Player reporting against the real API and PostgreSQL (Phase 14.5 -
 * ADR-035): submission, validation and cleaning, match-participant checks,
 * duplicate prevention (including concurrent submissions, enforced by the
 * partial unique index), privacy, the admin queue and decisions with their
 * audit trail, and that nothing else - account status, blocks, wallets,
 * matches - is ever changed by a report or a decision.
 */
// A bidi override and its terminator, spelled by code point (invisible).
const RLO = String.fromCodePoint(0x202e);
const PDF = String.fromCodePoint(0x202c);
// Review M1: "❤" + variation selector-16 is two code points to PostgreSQL's
// char_length() but one to class-validator's isLength; 😀 is one code point
// but two UTF-16 units. Spelled by code point (VS16 is invisible).
const HEART_EMOJI = String.fromCodePoint(0x2764, 0xfe0f);
const GRIN = String.fromCodePoint(0x1f600);

type TestUser = { accessToken: string; userId: string; username: string };

const REASON = 'Checked the match history and chat logs';

describe('Player reports (e2e)', { timeout: 30000 }, () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = randomUUID().slice(0, 8);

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
  }, 30000);

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { contains: runId } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const reportIds = (
      await prisma.playerReport.findMany({
        where: {
          OR: [
            { reporterId: { in: userIds } },
            { reportedUserId: { in: userIds } },
          ],
        },
        select: { id: true },
      })
    ).map((r) => r.id);
    await prisma.adminAuditLog.deleteMany({
      where: {
        OR: [{ adminId: { in: userIds } }, { targetId: { in: reportIds } }],
      },
    });
    await prisma.playerReport.deleteMany({ where: { id: { in: reportIds } } });
    const matchIds = (
      await prisma.matchPlayer.findMany({
        where: { userId: { in: userIds } },
        select: { matchId: true },
      })
    ).map((m) => m.matchId);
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
    await prisma.userBlock.deleteMany({
      where: {
        OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }],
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

  let seq = 0;
  async function registerUser(label: string): Promise<TestUser> {
    seq += 1;
    const name =
      `${label.replace(/[^a-z0-9]/gi, '').slice(0, 5)}${seq}${randomUUID().replace(/-/g, '').slice(0, 8)}`.slice(
        0,
        20,
      );
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: `rp-${label}-${seq}-${runId}@example.com`,
        username: name,
        password: 'Passw0rd1',
        dateOfBirth: '2000-01-01',
      })
      .expect(201);
    return {
      accessToken: res.body.accessToken,
      userId: res.body.user.id,
      username: name,
    };
  }

  async function registerAdmin(label: string): Promise<TestUser> {
    const admin = await registerUser(label);
    await prisma.user.update({
      where: { id: admin.userId },
      data: { role: 'ADMIN' },
    });
    return admin;
  }

  const as = (user: TestUser | null) => ({
    get: (path: string) => {
      const r = request(app.getHttpServer()).get(`/api/v1${path}`);
      return user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r;
    },
    post: (path: string, body: object = {}) => {
      const r = request(app.getHttpServer()).post(`/api/v1${path}`).send(body);
      return user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r;
    },
  });

  const report = (from: TestUser, body: object) =>
    as(from).post('/reports', body);

  /** A free tic-tac-toe match between two players, from an accepted challenge. */
  async function matchBetween(x: TestUser, o: TestUser): Promise<string> {
    const challenge = await as(x)
      .post('/challenges', { gameId: 'tic_tac_toe', opponentUserId: o.userId })
      .expect(201);
    const accepted = await as(o)
      .post(`/challenges/${challenge.body.id}/accept`)
      .expect(200);
    return accepted.body.matchId as string;
  }

  /** Ends a match so each test pair can start another (one open match each). */
  async function finish(matchId: string, x: TestUser, o: TestUser) {
    for (const [p, cell] of [
      [x, 0],
      [o, 3],
      [x, 1],
      [o, 4],
      [x, 2],
    ] as const) {
      await as(p)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          payload: { cell },
        })
        .expect(200);
    }
  }

  describe('submitting a report', () => {
    it('requires authentication', async () => {
      await as(null)
        .post('/reports', {
          reportedUserId: randomUUID(),
          reason: 'CHEATING',
        })
        .expect(401);
    });

    it('records a profile report and returns only a receipt', async () => {
      const a = await registerUser('pa');
      const b = await registerUser('pb');
      const res = await report(a, {
        reportedUserId: b.userId,
        reason: 'HARASSMENT',
        description: 'Sent abusive messages after the game.',
      }).expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        reportedUserId: b.userId,
        matchId: null,
        reason: 'HARASSMENT',
        status: 'OPEN',
        createdAt: expect.any(String),
      });
      const row = await prisma.playerReport.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row).toMatchObject({
        reporterId: a.userId,
        reportedUserId: b.userId,
        contextKey: 'profile',
        description: 'Sent abusive messages after the game.',
        status: 'OPEN',
      });
    });

    it('cleans the description server-side', async () => {
      const a = await registerUser('ca');
      const b = await registerUser('cb');
      const res = await report(a, {
        reportedUserId: b.userId,
        reason: 'OTHER',
        description: `  Bad\u0000 ${RLO}word${PDF}   here\r\n\r\n\r\n\r\nnext\u0007 line\t\tend  `,
      }).expect(201);
      const row = await prisma.playerReport.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row.description).toBe('Bad word here\n\nnext line end');

      const c = await registerUser('cc');
      const blank = await report(a, {
        reportedUserId: c.userId,
        reason: 'OTHER',
        description: ' \n\t\u0000 ',
      }).expect(201);
      expect(
        (
          await prisma.playerReport.findUniqueOrThrow({
            where: { id: blank.body.id },
          })
        ).description,
      ).toBeNull();
    });

    it('rejects invalid input', async () => {
      const a = await registerUser('va');
      const b = await registerUser('vb');
      const base = { reportedUserId: b.userId, reason: 'CHEATING' };
      await report(a, { ...base, reason: 'BAD_VIBES' }).expect(400);
      await report(a, { reason: 'CHEATING' }).expect(400);
      await report(a, { ...base, reportedUserId: 'not-a-uuid' }).expect(400);
      await report(a, { ...base, matchId: 'not-a-uuid' }).expect(400);
      await report(a, { ...base, description: 'x'.repeat(501) }).expect(400);
      await report(a, { ...base, description: 42 }).expect(400);
      // Fields a player must never set.
      await report(a, { ...base, status: 'ACTIONED' }).expect(400);
      await report(a, { ...base, reporterId: b.userId }).expect(400);
      expect(
        await prisma.playerReport.count({ where: { reporterId: a.userId } }),
      ).toBe(0);
    });

    it('accepts a description of exactly 500 characters', async () => {
      const a = await registerUser('la');
      const b = await registerUser('lb');
      await report(a, {
        reportedUserId: b.userId,
        reason: 'OTHER',
        description: 'y'.repeat(500),
      }).expect(201);
    });

    it('refuses a report on yourself', async () => {
      const a = await registerUser('sa');
      await report(a, { reportedUserId: a.userId, reason: 'CHEATING' }).expect(
        400,
      );
    });

    it('only players can be reported: unknown users, admins and the system account are "not found"', async () => {
      const a = await registerUser('ra');
      const admin = await registerAdmin('radm');
      for (const id of [randomUUID(), admin.userId, SYSTEM_ACCOUNT_USER_ID]) {
        // The system account id is not a UUID, so it fails validation first.
        const res = await report(a, { reportedUserId: id, reason: 'CHEATING' });
        expect([400, 404]).toContain(res.status);
      }
      await report(a, {
        reportedUserId: admin.userId,
        reason: 'CHEATING',
      }).expect(404);
    });

    it('a suspended player cannot report', async () => {
      const a = await registerUser('xa');
      const b = await registerUser('xb');
      await prisma.user.update({
        where: { id: a.userId },
        data: { status: 'SUSPENDED' },
      });
      const res = await report(a, {
        reportedUserId: b.userId,
        reason: 'CHEATING',
      });
      expect([401, 403]).toContain(res.status);
      expect(
        await prisma.playerReport.count({ where: { reporterId: a.userId } }),
      ).toBe(0);
    });

    it('caps how many reports one player can send in a day', async () => {
      const a = await registerUser('qa');
      const b = await registerUser('qb');
      const c = await registerUser('qc');
      // A day's worth of earlier reports (distinct contexts, so the
      // one-open-report index allows them all).
      await prisma.playerReport.createMany({
        data: Array.from({ length: MAX_REPORTS_PER_DAY - 1 }, (_, i) => ({
          reporterId: a.userId,
          reportedUserId: c.userId,
          contextKey: `match:${randomUUID()}-${i}`,
          reason: 'OTHER' as const,
        })),
      });
      // The last one allowed today...
      await report(a, { reportedUserId: b.userId, reason: 'CHEATING' }).expect(
        201,
      );
      // ...and then no more.
      const res = await report(a, {
        reportedUserId: c.userId,
        reason: 'CHEATING',
      }).expect(429);
      expect(res.body.message).toMatch(/a lot of reports today/);
      expect(
        await prisma.playerReport.count({ where: { reporterId: a.userId } }),
      ).toBe(MAX_REPORTS_PER_DAY);
    });

    it('five simultaneous submissions at 19 reports: exactly one succeeds and the day ends at 20 (review M2)', async () => {
      const a = await registerUser('za');
      const earlier = await registerUser('zc');
      // Five distinct, individually valid targets (one context each), so the
      // only thing that can refuse four of them is the daily limit.
      const targets: TestUser[] = [];
      for (let i = 0; i < 5; i++) targets.push(await registerUser(`zt${i}`));
      await prisma.playerReport.createMany({
        data: Array.from({ length: MAX_REPORTS_PER_DAY - 1 }, (_, i) => ({
          reporterId: a.userId,
          reportedUserId: earlier.userId,
          contextKey: `match:${randomUUID()}-${i}`,
          reason: 'OTHER' as const,
        })),
      });

      const results = await Promise.all(
        targets.map((t) =>
          report(a, { reportedUserId: t.userId, reason: 'CHEATING' }),
        ),
      );

      expect(results.map((r) => r.status).sort()).toEqual([
        201, 429, 429, 429, 429,
      ]);
      expect(
        await prisma.playerReport.count({ where: { reporterId: a.userId } }),
      ).toBe(MAX_REPORTS_PER_DAY);
    });

    it('the limit locks per reporter: two reporters at 19 at the same time each get their twentieth (review M2)', async () => {
      const reporters = [await registerUser('ya'), await registerUser('yb')];
      const earlier = await registerUser('yc');
      const targets: TestUser[] = [];
      for (let i = 0; i < 3; i++) targets.push(await registerUser(`yt${i}`));
      await prisma.playerReport.createMany({
        data: reporters.flatMap((r) =>
          Array.from({ length: MAX_REPORTS_PER_DAY - 1 }, (_, i) => ({
            reporterId: r.userId,
            reportedUserId: earlier.userId,
            contextKey: `match:${randomUUID()}-${i}`,
            reason: 'OTHER' as const,
          })),
        ),
      });

      const results = await Promise.all(
        reporters.flatMap((r) =>
          targets.map(async (t) => ({
            reporter: r.userId,
            status: (
              await report(r, { reportedUserId: t.userId, reason: 'CHEATING' })
            ).status,
          })),
        ),
      );

      for (const r of reporters) {
        const mine = results
          .filter((x) => x.reporter === r.userId)
          .map((x) => x.status)
          .sort();
        expect(mine).toEqual([201, 429, 429]);
        expect(
          await prisma.playerReport.count({ where: { reporterId: r.userId } }),
        ).toBe(MAX_REPORTS_PER_DAY);
      }
    });
  });

  describe('description length is counted as the database counts it (review M1)', () => {
    async function storedLength(id: string): Promise<number> {
      const rows = await prisma.$queryRaw<{ n: number }[]>`
        SELECT char_length("description")::int AS n FROM "player_reports" WHERE "id" = ${id}`;
      return rows[0].n;
    }

    it('500 database characters of emoji with variation selectors are stored; 501 are a 400, not a 500', async () => {
      const a = await registerUser('ea');
      const b = await registerUser('eb');
      const c = await registerUser('ec');

      // 250 x heart+VS16 = 500 code points (class-validator would say 250).
      const ok = await report(a, {
        reportedUserId: b.userId,
        reason: 'OTHER',
        description: HEART_EMOJI.repeat(250),
      }).expect(201);
      expect(await storedLength(ok.body.id)).toBe(500);

      const over = await report(a, {
        reportedUserId: c.userId,
        reason: 'OTHER',
        description: HEART_EMOJI.repeat(250) + 'a',
      }).expect(400);
      expect(JSON.stringify(over.body.message)).toMatch(
        /description must be at most 500 characters/,
      );

      // The review's case: 600 code points that class-validator counted as
      // 300 - previously accepted, then rejected by the CHECK with a 500.
      await report(a, {
        reportedUserId: c.userId,
        reason: 'OTHER',
        description: HEART_EMOJI.repeat(300),
      }).expect(400);
      expect(
        await prisma.playerReport.count({
          where: { reporterId: a.userId, reportedUserId: c.userId },
        }),
      ).toBe(0);
    });

    it('an astral emoji is one database character: 500 are stored, 501 are a 400', async () => {
      const a = await registerUser('fa');
      const b = await registerUser('fb');
      const c = await registerUser('fc');
      const ok = await report(a, {
        reportedUserId: b.userId,
        reason: 'OTHER',
        description: GRIN.repeat(500), // 1000 UTF-16 units
      }).expect(201);
      expect(await storedLength(ok.body.id)).toBe(500);
      await report(a, {
        reportedUserId: c.userId,
        reason: 'OTHER',
        description: GRIN.repeat(501),
      }).expect(400);
    });

    it('plain text at the boundary: 500 stored, 501 a 400', async () => {
      const a = await registerUser('ga1');
      const b = await registerUser('gb1');
      const c = await registerUser('gc1');
      const ok = await report(a, {
        reportedUserId: b.userId,
        reason: 'OTHER',
        description: 'z'.repeat(500),
      }).expect(201);
      expect(await storedLength(ok.body.id)).toBe(500);
      await report(a, {
        reportedUserId: c.userId,
        reason: 'OTHER',
        description: 'z'.repeat(501),
      }).expect(400);
    });
  });

  describe('duplicate prevention', () => {
    it('one open report per player and context; a new one once it is decided', async () => {
      const a = await registerUser('da');
      const b = await registerUser('db');
      const admin = await registerAdmin('dadm');
      const body = { reportedUserId: b.userId, reason: 'CHEATING' };

      const first = await report(a, body).expect(201);
      const dup = await report(a, { ...body, reason: 'HARASSMENT' }).expect(
        409,
      );
      expect(dup.body.message).toMatch(/already reported/);

      // A different context (a match they played) is a separate report.
      const matchId = await matchBetween(a, b);
      await report(a, { ...body, matchId }).expect(201);
      await report(a, { ...body, matchId }).expect(409);

      // Another reporter is independent.
      const c = await registerUser('dc');
      await report(c, body).expect(201);

      await as(admin)
        .post(`/admin/reports/${first.body.id}/decision`, {
          decision: 'DISMISSED',
          reason: REASON,
        })
        .expect(200);
      await report(a, body).expect(201);
    });

    it('concurrent identical submissions create exactly one report', async () => {
      const a = await registerUser('ka');
      const b = await registerUser('kb');
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          report(a, { reportedUserId: b.userId, reason: 'CHEATING' }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
      expect(
        await prisma.playerReport.count({
          where: { reporterId: a.userId, reportedUserId: b.userId },
        }),
      ).toBe(1);
    });

    it('the database itself refuses a second open report in the same context', async () => {
      const a = await registerUser('ia');
      const b = await registerUser('ib');
      const row = {
        reporterId: a.userId,
        reportedUserId: b.userId,
        contextKey: 'profile',
        reason: 'OTHER' as const,
      };
      await prisma.playerReport.create({ data: row });
      await expect(prisma.playerReport.create({ data: row })).rejects.toThrow();
      await expect(
        prisma.playerReport.create({
          data: { ...row, reportedUserId: a.userId },
        }),
      ).rejects.toThrow(); // the not-self CHECK constraint
    });
  });

  describe('match reports', () => {
    it('records the match when both players took part', async () => {
      const a = await registerUser('ma');
      const b = await registerUser('mb');
      const matchId = await matchBetween(a, b);
      const res = await report(a, {
        reportedUserId: b.userId,
        reason: 'UNSPORTSMANLIKE',
        matchId,
      }).expect(201);
      expect(res.body.matchId).toBe(matchId);
      const row = await prisma.playerReport.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row.contextKey).toBe(`match:${matchId}`);
    });

    it('only the match participants can report each other about it', async () => {
      const a = await registerUser('na');
      const b = await registerUser('nb');
      const outsider = await registerUser('no');
      const matchId = await matchBetween(a, b);

      // An outsider reporting a player of that match.
      await report(outsider, {
        reportedUserId: b.userId,
        reason: 'CHEATING',
        matchId,
      }).expect(404);
      // A participant reporting someone who was not in it.
      await report(a, {
        reportedUserId: outsider.userId,
        reason: 'CHEATING',
        matchId,
      }).expect(404);
      // A match that does not exist.
      await report(a, {
        reportedUserId: b.userId,
        reason: 'CHEATING',
        matchId: randomUUID(),
      }).expect(404);
      expect(
        await prisma.playerReport.count({
          where: { reporterId: { in: [a.userId, outsider.userId] } },
        }),
      ).toBe(0);
    });
  });

  describe('a report changes nothing else, and stays private', () => {
    it('no status, block, wallet, match or notification change for anyone', async () => {
      const a = await registerUser('ua');
      const b = await registerUser('ub');
      const matchId = await matchBetween(a, b);
      // a has blocked b: the block must stay exactly as it is.
      await as(a).post('/blocks', { userId: b.userId }).expect(200);

      const snapshot = async () => ({
        users: await prisma.user.findMany({
          where: { id: { in: [a.userId, b.userId] } },
          select: { id: true, status: true },
          orderBy: { id: 'asc' },
        }),
        wallets: await prisma.wallet.findMany({
          where: { userId: { in: [a.userId, b.userId] } },
          select: {
            userId: true,
            availableBalanceMinor: true,
            heldBalanceMinor: true,
          },
          orderBy: { userId: 'asc' },
        }),
        ledger: await prisma.ledgerEntry.count({
          where: { userId: { in: [a.userId, b.userId] } },
        }),
        match: await prisma.match.findUniqueOrThrow({
          where: { id: matchId },
          select: { status: true, winnerUserId: true, stateVersion: true },
        }),
        blocks: await prisma.userBlock.count({
          where: { blockerId: a.userId, blockedId: b.userId },
        }),
        inbox: await prisma.inboxNotification.count({
          where: { userId: b.userId },
        }),
      });
      const before = await snapshot();

      await report(a, {
        reportedUserId: b.userId,
        reason: 'HARASSMENT',
        matchId,
      }).expect(201);

      expect(await snapshot()).toEqual(before);
    });

    it('players have no way to read reports', async () => {
      const a = await registerUser('ga');
      const b = await registerUser('gb');
      const res = await report(a, {
        reportedUserId: b.userId,
        reason: 'CHEATING',
      }).expect(201);
      for (const path of ['/reports', `/reports/${res.body.id}`]) {
        await as(b).get(path).expect(404);
        await as(a).get(path).expect(404);
      }
      // ...and the admin routes are refused to both.
      for (const user of [a, b]) {
        await as(user).get('/admin/reports').expect(403);
        await as(user).get(`/admin/reports/${res.body.id}`).expect(403);
      }
    });
  });

  describe('admin review', () => {
    async function seed() {
      const reporter = await registerUser('ar');
      const reported = await registerUser('ad');
      const admin = await registerAdmin('aadm');
      const matchId = await matchBetween(reporter, reported);
      const res = await report(reporter, {
        reportedUserId: reported.userId,
        reason: 'CHEATING',
        description: 'Moves were impossibly fast.',
        matchId,
      }).expect(201);
      return { reporter, reported, admin, matchId, reportId: res.body.id };
    }

    it('every admin route needs an admin, server-side', async () => {
      const { reporter, reportId } = await seed();
      await as(null).get('/admin/reports').expect(401);
      await as(null).get(`/admin/reports/${reportId}`).expect(401);
      // An unauthenticated admin mutation is refused by the global admin
      // CSRF guard (no bearer token, no CSRF token) before authentication.
      await as(null)
        .post(`/admin/reports/${reportId}/decision`, {
          decision: 'DISMISSED',
          reason: REASON,
        })
        .expect(403);
      await as(reporter)
        .post(`/admin/reports/${reportId}/decision`, {
          decision: 'DISMISSED',
          reason: REASON,
        })
        .expect(403);
      expect(
        (
          await prisma.playerReport.findUniqueOrThrow({
            where: { id: reportId },
          })
        ).status,
      ).toBe('OPEN');
    });

    it('the queue shows reporter, reported player, match, reason and date', async () => {
      const { reporter, reported, admin, matchId, reportId } = await seed();
      const res = await as(admin)
        .get(`/admin/reports?status=OPEN&reportedUserId=${reported.userId}`)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        id: reportId,
        reason: 'CHEATING',
        description: 'Moves were impossibly fast.',
        status: 'OPEN',
        reporter: { id: reporter.userId, username: reporter.username },
        reportedUser: { id: reported.userId, username: reported.username },
        match: { id: matchId, gameId: 'tic_tac_toe' },
        matchId,
        decisionReason: null,
      });
      expect(Date.parse(res.body.items[0].createdAt)).not.toBeNaN();

      const byReporter = await as(admin)
        .get(`/admin/reports?reporterId=${reporter.userId}`)
        .expect(200);
      expect(byReporter.body.items.map((r: { id: string }) => r.id)).toEqual([
        reportId,
      ]);
      await as(admin).get('/admin/reports?status=NOPE').expect(400);
    });

    it('detail counts every report against the same player', async () => {
      const { reported, admin, reportId } = await seed();
      const other = await registerUser('ao');
      await report(other, {
        reportedUserId: reported.userId,
        reason: 'HARASSMENT',
      }).expect(201);
      const res = await as(admin).get(`/admin/reports/${reportId}`).expect(200);
      expect(res.body.reportsAgainstPlayer).toEqual({ open: 2, total: 2 });
      await as(admin).get(`/admin/reports/${randomUUID()}`).expect(404);
      await as(admin).get('/admin/reports/not-a-uuid').expect(400);
    });

    it.each([
      ['REVIEWED', 'REPORT_REVIEWED'],
      ['DISMISSED', 'REPORT_DISMISSED'],
      ['ACTIONED', 'REPORT_ACTIONED'],
    ])(
      'a %s decision needs a reason, is audited, and happens once',
      async (decision, action) => {
        const { reported, admin, reportId } = await seed();
        const url = `/admin/reports/${reportId}/decision`;

        await as(admin).post(url, { decision }).expect(400);
        await as(admin)
          .post(url, { decision, reason: '   short   ' })
          .expect(400);
        await as(admin)
          .post(url, { decision: 'OPEN', reason: REASON })
          .expect(400);

        const before = await prisma.user.findUniqueOrThrow({
          where: { id: reported.userId },
          select: { status: true },
        });
        const res = await as(admin)
          .post(url, { decision, reason: `  ${REASON}  ` })
          .expect(200);
        expect(res.body).toMatchObject({
          status: decision,
          decisionReason: REASON,
          decidedByAdminId: admin.userId,
          decidedByUsername: admin.username,
        });
        expect(res.body.decidedAt).not.toBeNull();

        const audit = await prisma.adminAuditLog.findMany({
          where: { targetType: 'REPORT', targetId: reportId },
        });
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({
          action,
          adminId: admin.userId,
          detail: REASON,
        });

        // Already decided: refused, and nothing more is recorded.
        await as(admin)
          .post(url, { decision: 'DISMISSED', reason: REASON })
          .expect(409);
        expect(
          await prisma.adminAuditLog.count({
            where: { targetType: 'REPORT', targetId: reportId },
          }),
        ).toBe(1);

        // Never an automatic consequence, even when "actioned".
        expect(
          await prisma.user.findUniqueOrThrow({
            where: { id: reported.userId },
            select: { status: true },
          }),
        ).toEqual(before);
      },
    );

    it('concurrent decisions: exactly one wins and one audit entry exists', async () => {
      const { admin, reportId } = await seed();
      const second = await registerAdmin('aadm2');
      const results = await Promise.all(
        [admin, second, admin, second].map((who, i) =>
          as(who).post(`/admin/reports/${reportId}/decision`, {
            decision: i % 2 ? 'DISMISSED' : 'REVIEWED',
            reason: REASON,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
      expect(
        await prisma.adminAuditLog.count({
          where: { targetType: 'REPORT', targetId: reportId },
        }),
      ).toBe(1);
    });

    it('decisions appear in the audit-log viewer', async () => {
      const { admin, reportId } = await seed();
      await as(admin)
        .post(`/admin/reports/${reportId}/decision`, {
          decision: 'REVIEWED',
          reason: REASON,
        })
        .expect(200);
      const res = await as(admin)
        .get(`/admin/audit-logs?targetType=REPORT&targetId=${reportId}`)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        action: 'REPORT_REVIEWED',
        targetType: 'REPORT',
        targetId: reportId,
      });
    });

    it('an admin decision leaves the reported player, their wallet and the match untouched', async () => {
      const { reporter, reported, admin, matchId, reportId } = await seed();
      await finish(matchId, reporter, reported);
      const snapshot = async () => ({
        user: await prisma.user.findUniqueOrThrow({
          where: { id: reported.userId },
          select: { status: true },
        }),
        wallet: await prisma.wallet.findUniqueOrThrow({
          where: { userId: reported.userId },
          select: { availableBalanceMinor: true, heldBalanceMinor: true },
        }),
        ledger: await prisma.ledgerEntry.count({
          where: { userId: reported.userId },
        }),
        match: await prisma.match.findUniqueOrThrow({
          where: { id: matchId },
          select: { status: true, winnerUserId: true },
        }),
        tokens: await prisma.refreshToken.count({
          where: { userId: reported.userId, revokedAt: null },
        }),
      });
      const before = await snapshot();
      await as(admin)
        .post(`/admin/reports/${reportId}/decision`, {
          decision: 'ACTIONED',
          reason: REASON,
        })
        .expect(200);
      expect(await snapshot()).toEqual(before);
      // The reported player can still use the app normally.
      await as(reported).get('/wallet').expect(200);
    });
  });

  describe('bounded lock waits (OUTSTANDING_WORK item 43)', () => {
    it(
      'a match report whose insert waits on the match row past the timeout is a 429 (a non-raw statement) and writes nothing',
      async () => {
        const a = await registerUser('ltc');
        const b = await registerUser('ltd');
        const matchId = await matchBetween(a, b);
        // A command holds the match row; the report's insert must check its
        // foreign key to that row (FOR KEY SHARE), which waits - in an ordinary
        // Prisma `create`, not a raw statement.
        const lock = await holdTransaction(
          prisma,
          (tx) =>
            tx.$executeRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`,
        );
        const pending = report(a, {
          reportedUserId: b.userId,
          reason: 'CHEATING',
          matchId,
        }).then((r) => r);
        let res!: request.Response;
        try {
          const blocked = await waitForBackendBlockedBy(prisma, lock.pid, {
            query: /INSERT INTO "public"\."player_reports"/,
          });
          expect(blocked[0].wait_event_type).toBe('Lock');
          expect(blocked[0].query).toMatch(
            /INSERT INTO "public"\."player_reports"/,
          );
          res = await pending;
        } finally {
          await releaseAndSettle(lock, pending);
        }
        await lock.held;

        expect(res.status).toBe(429);
        expect(res.body.message).toBe(SOCIAL_LOCK_BUSY_MESSAGE);
        expect(
          await prisma.playerReport.count({ where: { reporterId: a.userId } }),
        ).toBe(0);
        await report(a, {
          reportedUserId: b.userId,
          reason: 'CHEATING',
          matchId,
        }).expect(201);
      },
      RACE_TEST_TIMEOUT_MS,
    );

    it(
      'a report kept waiting on its reporter lock past the timeout is a 429, writes nothing, and can be retried',
      async () => {
        const a = await registerUser('lta');
        const b = await registerUser('ltb');
        // The reporter lock (namespace 1451, see ReportsService), held by a
        // test-owned transaction for longer than the lock timeout.
        const lock = await holdTransaction(
          prisma,
          (tx) =>
            tx.$executeRaw`SELECT pg_advisory_xact_lock(1451::int, hashtext(${a.userId}))`,
        );
        const pending = report(a, {
          reportedUserId: b.userId,
          reason: 'CHEATING',
        }).then((r) => r);
        let res!: request.Response;
        try {
          const blocked = await waitForBackendBlockedBy(prisma, lock.pid, {
            query: /pg_advisory_xact_lock/,
          });
          expect(blocked[0].wait_event_type).toBe('Lock');
          expect(blocked[0].query).toMatch(/pg_advisory_xact_lock/);
          // Still held: the request can only finish by timing out.
          res = await pending;
        } finally {
          await releaseAndSettle(lock, pending);
        }
        await lock.held;

        expect(res.status).toBe(429);
        expect(res.body.message).toBe(SOCIAL_LOCK_BUSY_MESSAGE);
        expect(
          await prisma.playerReport.count({ where: { reporterId: a.userId } }),
        ).toBe(0);
        // Nothing was left behind: the same report goes through now.
        await report(a, {
          reportedUserId: b.userId,
          reason: 'CHEATING',
        }).expect(201);
      },
      RACE_TEST_TIMEOUT_MS,
    );
  });
});
