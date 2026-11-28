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

/**
 * Admin user management and moderation base against the real API and
 * PostgreSQL (Phase 14.2 - ADR-032): server-side authorization, user search
 * and details, suspension and reinstatement (with what they must and must not
 * touch), game availability, and the audit-log viewer.
 */
type TestUser = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  username: string;
  email: string;
};

const PASSWORD = 'Passw0rd1';
const REASON = 'Repeated abuse reported in support ticket 512';
/** Disabled by default; this file enables it only briefly and restores it. */
const TOGGLE_GAME = 'dice';

describe('Admin moderation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let toggleGameWasEnabled: boolean;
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
    toggleGameWasEnabled = (
      await prisma.game.findUniqueOrThrow({ where: { id: TOGGLE_GAME } })
    ).enabled;
  }, 30000);

  afterAll(async () => {
    await prisma.game.update({
      where: { id: TOGGLE_GAME },
      data: { enabled: toggleGameWasEnabled },
    });
    await prisma.game.deleteMany({ where: { id: `unimpl_${runId}` } });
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
    await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
    await prisma.challenge.deleteMany({
      where: {
        OR: [
          { challengerId: { in: userIds } },
          { opponentId: { in: userIds } },
        ],
      },
    });
    await prisma.adminAuditLog.deleteMany({
      where: {
        OR: [{ adminId: { in: userIds } }, { targetId: { in: userIds } }],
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
    const name = username(label);
    const mail = email(`${label}${seq++}`);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: mail,
        username: name,
        password: PASSWORD,
        dateOfBirth: '2000-01-01',
      })
      .expect(201);
    return {
      accessToken: res.body.accessToken,
      refreshToken: res.body.refreshToken,
      userId: res.body.user.id,
      username: name,
      email: mail,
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

  const api = (user: TestUser | null) => ({
    get: (path: string) => {
      const r = request(app.getHttpServer()).get(`/api/v1${path}`);
      return user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r;
    },
    post: (path: string, body: object = {}) => {
      const r = request(app.getHttpServer()).post(`/api/v1${path}`);
      return (
        user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r
      ).send(body);
    },
  });

  async function challengeAndMaybeAccept(
    x: TestUser,
    o: TestUser,
    gameId: string,
    accept: boolean,
  ): Promise<{ challengeId: string; matchId?: string }> {
    const challenge = await api(x)
      .post('/challenges', { gameId, opponentUserId: o.userId })
      .expect(201);
    if (!accept) return { challengeId: challenge.body.id };
    const accepted = await api(o)
      .post(`/challenges/${challenge.body.id}/accept`)
      .expect(200);
    return { challengeId: challenge.body.id, matchId: accepted.body.matchId };
  }

  describe('authorization (server side)', () => {
    it('refuses every moderation endpoint to a non-admin, and to no one signed in', async () => {
      const player = await registerUser('modplayer');
      const other = await registerUser('modother');
      const calls: [string, string][] = [
        ['get', '/admin/users'],
        ['get', `/admin/users/${other.userId}`],
        ['post', `/admin/users/${other.userId}/suspend`],
        ['post', `/admin/users/${other.userId}/reinstate`],
        ['get', '/admin/games'],
        ['post', `/admin/games/${TOGGLE_GAME}/enable`],
        ['post', `/admin/games/${TOGGLE_GAME}/disable`],
        ['get', '/admin/audit-logs'],
      ];
      for (const [method, path] of calls) {
        const asPlayer =
          method === 'get'
            ? api(player).get(path)
            : api(player).post(path, { reason: REASON });
        await asPlayer.expect(403);
        // Signed out: a read is unauthenticated (401); a mutation is refused
        // first by the global admin CSRF guard (403). Either way, refused.
        const anonymous = await (method === 'get'
          ? api(null).get(path)
          : api(null).post(path, { reason: REASON }));
        expect(anonymous.status).toBe(method === 'get' ? 401 : 403);
      }
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: other.userId },
      });
      expect(row.status).toBe('ACTIVE');
    });
  });

  describe('user search and details', () => {
    it('finds users by username, email or exact id, with filters and pages', async () => {
      const admin = await registerAdmin('modsearch');
      const a = await registerUser('findme');
      const b = await registerUser('findme');

      const byName = await api(admin)
        .get(`/admin/users?q=${a.username.slice(0, 8)}`)
        .expect(200);
      expect(byName.body.items.map((u: { id: string }) => u.id)).toContain(
        a.userId,
      );
      const byEmail = await api(admin)
        .get(`/admin/users?q=${encodeURIComponent(a.email.toUpperCase())}`)
        .expect(200);
      expect(byEmail.body.items).toEqual([
        expect.objectContaining({ id: a.userId, username: a.username }),
      ]);
      const byId = await api(admin)
        .get(`/admin/users?q=${b.userId}`)
        .expect(200);
      expect(byId.body.items.map((u: { id: string }) => u.id)).toEqual([
        b.userId,
      ]);
      expect(JSON.stringify(byId.body)).not.toContain('passwordHash');

      const page1 = await api(admin)
        .get(`/admin/users?q=findme&limit=1`)
        .expect(200);
      expect(page1.body.items).toHaveLength(1);
      expect(page1.body.nextCursor).not.toBeNull();
      const page2 = await api(admin)
        .get(`/admin/users?q=findme&limit=1&cursor=${page1.body.nextCursor}`)
        .expect(200);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);

      const admins = await api(admin)
        .get('/admin/users?role=ADMIN')
        .expect(200);
      expect(
        admins.body.items.every((u: { role: string }) => u.role === 'ADMIN'),
      ).toBe(true);

      await api(admin).get('/admin/users?q=a').expect(400);
      await api(admin).get('/admin/users?status=BANNED').expect(400);
      await api(admin).get('/admin/users?limit=500').expect(400);
    });

    it('shows a user with read-only balances, open matches and whether they can be suspended', async () => {
      const admin = await registerAdmin('moddetail');
      const x = await registerUser('detx');
      const o = await registerUser('deto');
      const { matchId } = await challengeAndMaybeAccept(
        x,
        o,
        'tic_tac_toe',
        true,
      );

      const detail = await api(admin)
        .get(`/admin/users/${x.userId}`)
        .expect(200);
      expect(detail.body).toMatchObject({
        id: x.userId,
        username: x.username,
        status: 'ACTIVE',
        role: 'USER',
        wallet: {
          currency: 'SLE',
          availableBalanceMinor: '0',
          heldBalanceMinor: '0',
        },
        matchesPlayed: 1,
        openMatches: [{ id: matchId, gameId: 'tic_tac_toe', status: 'ACTIVE' }],
        canSuspend: true,
        protectedReason: null,
        suspension: null,
        moderationHistory: [],
      });
      expect(JSON.stringify(detail.body)).not.toContain('passwordHash');

      const self = await api(admin)
        .get(`/admin/users/${admin.userId}`)
        .expect(200);
      expect(self.body).toMatchObject({
        canSuspend: false,
        protectedReason: 'You cannot suspend your own account',
      });
      await api(admin).get(`/admin/users/${randomUUID()}`).expect(404);
      await api(admin).get('/admin/users/no-such-user').expect(404);
      await api(admin).get('/admin/users/bad%20id%21').expect(400);
    });
  });

  describe('suspension', () => {
    it('requires a 10-500 character reason and nothing else', async () => {
      const admin = await registerAdmin('modreason');
      const target = await registerUser('reasonee');
      const path = `/admin/users/${target.userId}/suspend`;
      await api(admin).post(path, {}).expect(400);
      await api(admin).post(path, { reason: '   short   ' }).expect(400);
      await api(admin)
        .post(path, { reason: 'x'.repeat(501) })
        .expect(400);
      await api(admin).post(path, { reason: 42 }).expect(400);
      await api(admin)
        .post(path, { reason: REASON, status: 'DISABLED' })
        .expect(400);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: target.userId },
      });
      expect(row.status).toBe('ACTIVE');
    });

    it('suspends a player, signs them out everywhere and records it', async () => {
      const admin = await registerAdmin('modsusp');
      const target = await registerUser('suspendee');
      const res = await api(admin)
        .post(`/admin/users/${target.userId}/suspend`, {
          reason: `  ${REASON}  `,
        })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'SUSPENDED',
        canSuspend: false,
        suspension: { byAdminId: admin.userId, reason: REASON },
      });

      // Every way back in is closed.
      await api(target).get('/auth/me').expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: target.refreshToken })
        .expect(401);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: target.email, password: PASSWORD });
      expect(login.status).toBeGreaterThanOrEqual(400);
      const tokens = await prisma.refreshToken.findMany({
        where: { userId: target.userId },
      });
      expect(tokens.every((t) => t.revokedAt !== null)).toBe(true);

      const log = await prisma.adminAuditLog.findMany({
        where: { targetType: 'USER', targetId: target.userId },
      });
      expect(log).toEqual([
        expect.objectContaining({
          action: 'USER_SUSPENDED',
          adminId: admin.userId,
          detail: REASON,
        }),
      ]);
      expect(log[0].ipAddress).not.toBeNull();
    });

    it('never touches balances, financial records or finished results', async () => {
      const admin = await registerAdmin('modmoney');
      const target = await registerUser('moneyed');
      const winner = await registerUser('winner');
      await api(admin)
        .post(`/admin/wallets/${target.userId}/adjustments`, {
          direction: 'CREDIT',
          amountMinor: '25000',
          reason: 'Test fixture credit for e2e setup',
        })
        .expect(200);
      // A finished match the target lost.
      const { matchId } = await challengeAndMaybeAccept(
        target,
        winner,
        'tic_tac_toe',
        true,
      );
      await api(target)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);

      const walletBefore = await prisma.wallet.findUniqueOrThrow({
        where: { userId: target.userId },
      });
      const ledgerBefore = await prisma.ledgerEntry.count({
        where: { userId: target.userId },
      });
      const matchBefore = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });

      await api(admin)
        .post(`/admin/users/${target.userId}/suspend`, { reason: REASON })
        .expect(200);

      const walletAfter = await prisma.wallet.findUniqueOrThrow({
        where: { userId: target.userId },
      });
      expect(walletAfter.availableBalanceMinor).toBe(
        walletBefore.availableBalanceMinor,
      );
      expect(walletAfter.heldBalanceMinor).toBe(walletBefore.heldBalanceMinor);
      expect(walletAfter.availableBalanceMinor).toBe(25000n);
      expect(
        await prisma.ledgerEntry.count({ where: { userId: target.userId } }),
      ).toBe(ledgerBefore);
      const matchAfter = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(matchAfter).toMatchObject({
        status: matchBefore.status,
        winnerUserId: winner.userId,
        terminationReason: 'RESIGNATION',
      });
    });

    it('leaves a match in play running; the suspended player can no longer act in it', async () => {
      const admin = await registerAdmin('modactive');
      const x = await registerUser('actx');
      const o = await registerUser('acto');
      const { matchId } = await challengeAndMaybeAccept(
        x,
        o,
        'tic_tac_toe',
        true,
      );
      await api(admin)
        .post(`/admin/users/${x.userId}/suspend`, { reason: REASON })
        .expect(200);

      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(match.status).toBe('ACTIVE');
      expect(match.winnerUserId).toBeNull();
      await api(x)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          payload: { cell: 0 },
        })
        .expect(401);
      const detail = await api(admin)
        .get(`/admin/users/${x.userId}`)
        .expect(200);
      expect(detail.body.openMatches).toEqual([
        { id: matchId, gameId: 'tic_tac_toe', status: 'ACTIVE' },
      ]);
    });

    it('cancels pending challenges, so none can start a match later', async () => {
      const admin = await registerAdmin('modchal');
      const x = await registerUser('chalx');
      const o = await registerUser('chalo');
      const sent = await challengeAndMaybeAccept(x, o, 'tic_tac_toe', false);
      // One pending challenge per pair and game: the reverse one uses another.
      const received = await challengeAndMaybeAccept(o, x, 'checkers', false);

      await api(admin)
        .post(`/admin/users/${x.userId}/suspend`, { reason: REASON })
        .expect(200);

      for (const id of [sent.challengeId, received.challengeId]) {
        const c = await prisma.challenge.findUniqueOrThrow({ where: { id } });
        expect(c.status).toBe('CANCELLED');
      }
      const accept = await api(o).post(
        `/challenges/${sent.challengeId}/accept`,
      );
      expect(accept.status).toBeGreaterThanOrEqual(400);
    });

    it('takes the player out of the matchmaking queue, so no one is matched with them', async () => {
      const admin = await registerAdmin('modqueue');
      const queued = await registerUser('queued');
      const next = await registerUser('nextin');
      const first = await api(queued)
        .post('/matchmaking/join', { gameId: 'tic_tac_toe' })
        .expect(200);
      expect(first.body.status).toBe('QUEUED');

      await api(admin)
        .post(`/admin/users/${queued.userId}/suspend`, { reason: REASON })
        .expect(200);

      const second = await api(next)
        .post('/matchmaking/join', { gameId: 'tic_tac_toe' })
        .expect(200);
      expect(second.body.status).toBe('QUEUED');
      expect(
        await prisma.matchPlayer.count({ where: { userId: queued.userId } }),
      ).toBe(0);
      await api(next).post('/matchmaking/leave').expect(204);
    });

    it('refuses your own account, another admin and the system account', async () => {
      const admin = await registerAdmin('modprot');
      const otherAdmin = await registerAdmin('modprot2');
      const system = await prisma.user.findFirstOrThrow({
        where: { role: 'SYSTEM' },
      });
      for (const [id, message] of [
        [admin.userId, 'You cannot suspend your own account'],
        [otherAdmin.userId, 'Admin accounts cannot be suspended here'],
        [system.id, 'The platform system account is protected'],
      ]) {
        const res = await api(admin)
          .post(`/admin/users/${id}/suspend`, { reason: REASON })
          .expect(403);
        expect(res.body.message).toBe(message);
      }
      expect(
        (
          await prisma.user.findUniqueOrThrow({
            where: { id: otherAdmin.userId },
          })
        ).status,
      ).toBe('ACTIVE');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: system.id } }))
          .status,
      ).toBe(system.status);
    });

    it('is idempotent under a race: exactly one of two suspensions succeeds', async () => {
      const admin = await registerAdmin('modrace');
      const target = await registerUser('raced');
      const [r1, r2] = await Promise.all([
        api(admin).post(`/admin/users/${target.userId}/suspend`, {
          reason: REASON,
        }),
        api(admin).post(`/admin/users/${target.userId}/suspend`, {
          reason: REASON,
        }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      expect(
        await prisma.adminAuditLog.count({
          where: { action: 'USER_SUSPENDED', targetId: target.userId },
        }),
      ).toBe(1);
      await api(admin)
        .post(`/admin/users/${target.userId}/suspend`, { reason: REASON })
        .expect(409);
      await api(admin)
        .post(`/admin/users/${randomUUID()}/suspend`, { reason: REASON })
        .expect(404);
    });
  });

  describe('reinstatement', () => {
    it('reinstates a suspended player with a reason, and they can sign in again', async () => {
      const admin = await registerAdmin('modrein');
      const target = await registerUser('reinstated');
      await api(admin)
        .post(`/admin/users/${target.userId}/reinstate`, { reason: REASON })
        .expect(409);
      await api(admin)
        .post(`/admin/users/${target.userId}/suspend`, { reason: REASON })
        .expect(200);
      await api(admin)
        .post(`/admin/users/${target.userId}/reinstate`, {})
        .expect(400);
      const res = await api(admin)
        .post(`/admin/users/${target.userId}/reinstate`, {
          reason: 'Appeal upheld after review of ticket 512',
        })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'ACTIVE',
        canSuspend: true,
        suspension: null,
      });
      expect(
        res.body.moderationHistory.map((h: { action: string }) => h.action),
      ).toEqual(['USER_REINSTATED', 'USER_SUSPENDED']);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: target.email, password: PASSWORD })
        .expect(200);
    });
  });

  describe('game availability', () => {
    it('lists every game, enabled or not, with whether it is implemented', async () => {
      const admin = await registerAdmin('modgames');
      await prisma.game.create({
        data: {
          id: `unimpl_${runId}`,
          displayName: 'Not built',
          description: 'A catalog row with no implementation',
          minPlayers: 2,
          maxPlayers: 2,
          enabled: false,
        },
      });
      const res = await api(admin).get('/admin/games').expect(200);
      const byId = new Map(
        res.body.map((g: { id: string }) => [g.id, g] as const),
      );
      expect(byId.get('tic_tac_toe')).toMatchObject({
        enabled: true,
        implemented: true,
      });
      expect(byId.get('ludo')).toMatchObject({
        enabled: false,
        implemented: true,
        minPlayers: 2,
        maxPlayers: 4,
      });
      expect(byId.get(`unimpl_${runId}`)).toMatchObject({
        implemented: false,
      });
      await api(admin)
        .post(`/admin/games/unimpl_${runId}/enable`, { reason: REASON })
        .expect(400);
      await api(admin)
        .post('/admin/games/no_such_game/enable', { reason: REASON })
        .expect(404);
    });

    it('enables and disables through Game.enabled, with a reason, and records both', async () => {
      const admin = await registerAdmin('modtoggle');
      await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/enable`, {})
        .expect(400);
      const enabled = await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/enable`, { reason: REASON })
        .expect(200);
      expect(enabled.body).toMatchObject({ id: TOGGLE_GAME, enabled: true });
      await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/enable`, { reason: REASON })
        .expect(409);

      const player = await registerUser('catalog');
      const catalog = await api(player).get('/games').expect(200);
      expect(JSON.stringify(catalog.body)).toContain(TOGGLE_GAME);

      await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/disable`, { reason: REASON })
        .expect(200);
      const after = await api(player).get('/games').expect(200);
      expect(JSON.stringify(after.body)).not.toContain(`"${TOGGLE_GAME}"`);

      const entries = await prisma.adminAuditLog.findMany({
        where: {
          targetType: 'GAME',
          targetId: TOGGLE_GAME,
          adminId: admin.userId,
        },
        orderBy: { createdAt: 'asc' },
      });
      expect(entries.map((e) => e.action)).toEqual([
        'GAME_ENABLED',
        'GAME_DISABLED',
      ]);
      expect(entries.every((e) => e.detail === REASON)).toBe(true);
    });

    it('disabling stops new matches - including a pending challenge - but not matches in play', async () => {
      const admin = await registerAdmin('moddis');
      const x = await registerUser('disx');
      const o = await registerUser('diso');
      const y = await registerUser('disy');
      const z = await registerUser('disz');
      await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/enable`, { reason: REASON })
        .expect(200);
      const playing = await challengeAndMaybeAccept(x, o, TOGGLE_GAME, true);
      const pending = await challengeAndMaybeAccept(y, z, TOGGLE_GAME, false);

      await api(admin)
        .post(`/admin/games/${TOGGLE_GAME}/disable`, { reason: REASON })
        .expect(200);

      // A pending challenge can no longer start a match, and stays pending.
      const accept = await api(z)
        .post(`/challenges/${pending.challengeId}/accept`)
        .expect(409);
      expect(accept.body.message).toBe('This game is not available right now');
      expect(
        (
          await prisma.challenge.findUniqueOrThrow({
            where: { id: pending.challengeId },
          })
        ).status,
      ).toBe('PENDING');
      // Nor can a new challenge or a matchmaking search.
      const fresh = await api(y).post('/challenges', {
        gameId: TOGGLE_GAME,
        opponentUserId: z.userId,
      });
      expect(fresh.status).toBeGreaterThanOrEqual(400);
      const queued = await api(y).post('/matchmaking/join', {
        gameId: TOGGLE_GAME,
      });
      expect(queued.status).toBeGreaterThanOrEqual(400);

      // The match already in play is untouched and can still finish.
      const match = await api(x).get(`/matches/${playing.matchId}`).expect(200);
      expect(match.body.status).toBe('ACTIVE');
      await api(x)
        .post(`/matches/${playing.matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);
      expect(
        (
          await prisma.match.findUniqueOrThrow({
            where: { id: playing.matchId },
          })
        ).status,
      ).toBe('COMPLETED');
    });
  });

  describe('audit-log viewer', () => {
    it('filters by action, admin, target and time, newest first, in pages', async () => {
      const admin = await registerAdmin('modaudit');
      const t1 = await registerUser('audita');
      const t2 = await registerUser('auditb');
      const start = new Date();
      await api(admin)
        .post(`/admin/users/${t1.userId}/suspend`, { reason: REASON })
        .expect(200);
      await api(admin)
        .post(`/admin/users/${t2.userId}/suspend`, { reason: REASON })
        .expect(200);
      await api(admin)
        .post(`/admin/users/${t1.userId}/reinstate`, { reason: REASON })
        .expect(200);

      const mine = await api(admin)
        .get(`/admin/audit-logs?adminId=${admin.userId}`)
        .expect(200);
      expect(mine.body.items.map((e: { action: string }) => e.action)).toEqual([
        'USER_REINSTATED',
        'USER_SUSPENDED',
        'USER_SUSPENDED',
      ]);
      expect(mine.body.items[0]).toMatchObject({
        adminUsername: admin.username,
        targetType: 'USER',
        targetId: t1.userId,
        detail: REASON,
      });

      const forT1 = await api(admin)
        .get(`/admin/audit-logs?targetType=USER&targetId=${t1.userId}`)
        .expect(200);
      expect(forT1.body.items).toHaveLength(2);
      const suspensions = await api(admin)
        .get(`/admin/audit-logs?action=USER_SUSPENDED&adminId=${admin.userId}`)
        .expect(200);
      expect(suspensions.body.items).toHaveLength(2);
      const windowed = await api(admin)
        .get(
          `/admin/audit-logs?adminId=${admin.userId}&from=${start.toISOString()}&to=${new Date(Date.now() + 60000).toISOString()}`,
        )
        .expect(200);
      expect(windowed.body.items).toHaveLength(3);
      const before = await api(admin)
        .get(
          `/admin/audit-logs?adminId=${admin.userId}&to=${start.toISOString()}`,
        )
        .expect(200);
      expect(before.body.items).toHaveLength(0);

      const page1 = await api(admin)
        .get(`/admin/audit-logs?adminId=${admin.userId}&limit=2`)
        .expect(200);
      expect(page1.body.items).toHaveLength(2);
      const page2 = await api(admin)
        .get(
          `/admin/audit-logs?adminId=${admin.userId}&limit=2&cursor=${page1.body.nextCursor}`,
        )
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.nextCursor).toBeNull();

      await api(admin).get('/admin/audit-logs?action=NOPE').expect(400);
      await api(admin).get('/admin/audit-logs?adminId=not-a-uuid').expect(400);
      await api(admin).get('/admin/audit-logs?targetType=MATCH').expect(400);
      await api(admin)
        .get(
          `/admin/audit-logs?from=${new Date().toISOString()}&to=${start.toISOString()}`,
        )
        .expect(400);
    });
  });
});
