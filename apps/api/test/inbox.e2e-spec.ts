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
import { InboxService } from '../src/inbox/inbox.service.js';
import { RealtimeEmitterService } from '../src/realtime/realtime-emitter.service.js';
import { MatchTimeoutService } from '../src/matches/match-timeout.service.js';

/**
 * The notification centre against the real API and PostgreSQL (Phase 14.3 -
 * ADR-033): notifications created by friend requests, challenges and match
 * results (match-found is covered with real Redis in CI); privacy and
 * permissions; pagination and unread counts; block and suspension handling.
 * Phase 14.3.1: notifications are written in the action's own transaction -
 * a simulated crash after commit loses nothing (checked after a restart), a
 * rolled-back action leaves none, a failed insert never breaks the action,
 * and concurrent deliveries stay unique.
 */
type TestUser = { accessToken: string; userId: string; username: string };

describe('Notification centre (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let inbox: InboxService;
  let emitter: RealtimeEmitterService;
  let matchTimeoutService: MatchTimeoutService;
  const runId = randomUUID().slice(0, 8);
  const email = (label: string) => `${label}-${runId}@example.com`;
  const username = (label: string) =>
    `${label.replace(/[^a-z0-9]/gi, '').slice(0, 6)}${randomUUID().replace(/-/g, '').slice(0, 10)}`.slice(
      0,
      20,
    );

  /** Boots a fresh application (a "new process") over the same database. */
  async function bootApp() {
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
    inbox = moduleFixture.get(InboxService);
    emitter = moduleFixture.get(RealtimeEmitterService);
    matchTimeoutService = moduleFixture.get(MatchTimeoutService);
  }

  /** Simulates a server restart after a crash. */
  async function restartApp() {
    vi.restoreAllMocks();
    await app.close();
    await bootApp();
  }

  beforeAll(bootApp, 30000);

  afterEach(() => vi.restoreAllMocks());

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
    await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
    await prisma.challenge.deleteMany({
      where: {
        OR: [
          { challengerId: { in: userIds } },
          { opponentId: { in: userIds } },
        ],
      },
    });
    await prisma.friendship.deleteMany({
      where: {
        OR: [{ userLowId: { in: userIds } }, { userHighId: { in: userIds } }],
      },
    });
    await prisma.friendRequest.deleteMany({
      where: {
        OR: [
          { requesterId: { in: userIds } },
          { addresseeId: { in: userIds } },
        ],
      },
    });
    await prisma.userBlock.deleteMany({
      where: {
        OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }],
      },
    });
    await prisma.inboxNotification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  let seq = 0;
  async function registerUser(label: string): Promise<TestUser> {
    const name = username(label);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: email(`${label}${seq++}`),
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

  const inboxOf = async (user: TestUser) =>
    (await api(user).get('/notifications').expect(200)).body as {
      items: Array<Record<string, unknown>>;
      nextCursor: string | null;
    };
  const unread = async (user: TestUser) =>
    (await api(user).get('/notifications/unread-count').expect(200)).body
      .count as number;

  async function challenge(x: TestUser, o: TestUser, accept: boolean) {
    const c = await api(x)
      .post('/challenges', { gameId: 'tic_tac_toe', opponentUserId: o.userId })
      .expect(201);
    if (!accept) return { challengeId: c.body.id as string };
    const a = await api(o).post(`/challenges/${c.body.id}/accept`).expect(200);
    return {
      challengeId: c.body.id as string,
      matchId: a.body.matchId as string,
    };
  }

  describe('events create notifications', () => {
    it('a friend request notifies the recipient; accepting it notifies the sender', async () => {
      const a = await registerUser('frqa');
      const b = await registerUser('frqb');
      const sent = await api(a)
        .post('/friends/requests', { userId: b.userId })
        .expect(201);

      const bInbox = await inboxOf(b);
      expect(bInbox.items).toEqual([
        expect.objectContaining({
          kind: 'FRIEND_REQUEST_RECEIVED',
          read: false,
          actor: {
            id: a.userId,
            username: a.username,
            displayName: null,
            avatarKey: null,
          },
        }),
      ]);
      expect(JSON.stringify(bInbox)).not.toContain('@example.com');
      expect(await inboxOf(a)).toEqual({ items: [], nextCursor: null });

      await api(b).post(`/friends/requests/${sent.body.id}/accept`).expect(200);
      const aInbox = await inboxOf(a);
      expect(aInbox.items).toEqual([
        expect.objectContaining({
          kind: 'FRIEND_REQUEST_ACCEPTED',
          actor: expect.objectContaining({ id: b.userId }),
        }),
      ]);
    });

    it('a challenge notifies the opponent; accepting it notifies the challenger with the match', async () => {
      const x = await registerUser('chx');
      const o = await registerUser('cho');
      const { challengeId, matchId } = await challenge(x, o, true);

      expect((await inboxOf(o)).items).toEqual([
        expect.objectContaining({
          kind: 'CHALLENGE_RECEIVED',
          challengeId,
          gameId: 'tic_tac_toe',
          actor: expect.objectContaining({ id: x.userId }),
        }),
      ]);
      expect((await inboxOf(x)).items).toEqual([
        expect.objectContaining({
          kind: 'CHALLENGE_ACCEPTED',
          challengeId,
          matchId,
          actor: expect.objectContaining({ id: o.userId }),
        }),
      ]);
    });

    it('a finished match gives each player their result', async () => {
      const x = await registerUser('resx');
      const o = await registerUser('reso');
      const { matchId } = await challenge(x, o, true);
      await api(x)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);

      const results = async (u: TestUser) =>
        (await inboxOf(u)).items.filter((n) => n.kind === 'MATCH_RESULT');
      expect(await results(x)).toEqual([
        expect.objectContaining({
          matchId,
          outcome: 'LOST',
          terminationReason: 'RESIGNATION',
          gameId: 'tic_tac_toe',
          actor: expect.objectContaining({ id: o.userId }),
        }),
      ]);
      expect(await results(o)).toEqual([
        expect.objectContaining({ matchId, outcome: 'WON' }),
      ]);
    });

    it('matchmaking notifies both players that a match was found (needs Redis)', async () => {
      const a = await registerUser('mmfa');
      const b = await registerUser('mmfb');
      await api(a)
        .post('/matchmaking/join', { gameId: 'tic_tac_toe' })
        .expect(200);
      const matched = await api(b)
        .post('/matchmaking/join', { gameId: 'tic_tac_toe' })
        .expect(200);
      expect(matched.body.status).toBe('MATCHED');
      for (const [me, them] of [
        [a, b],
        [b, a],
      ] as const) {
        expect(
          (await inboxOf(me)).items.filter((n) => n.kind === 'MATCH_FOUND'),
        ).toEqual([
          expect.objectContaining({
            matchId: matched.body.matchId,
            gameId: 'tic_tac_toe',
            actor: expect.objectContaining({ id: them.userId }),
          }),
        ]);
      }
    });

    it('pushes notification:new with the view and the unread count', async () => {
      const pushes: Array<{ userId: string; payload: unknown }> = [];
      const original = emitter.emitToUser.bind(emitter);
      vi.spyOn(emitter, 'emitToUser').mockImplementation(
        (userId, event, payload) => {
          if (event === 'notification:new') pushes.push({ userId, payload });
          original(userId, event, payload);
        },
      );
      const x = await registerUser('pushx');
      const o = await registerUser('pusho');
      await challenge(x, o, false);
      expect(pushes).toEqual([
        {
          userId: o.userId,
          payload: {
            notification: expect.objectContaining({
              kind: 'CHALLENGE_RECEIVED',
              actor: expect.objectContaining({ id: x.userId }),
            }),
            unreadCount: 1,
          },
        },
      ]);
    });
  });

  describe('privacy and permissions', () => {
    it('requires a signed-in user', async () => {
      await api(null).get('/notifications').expect(401);
      await api(null).get('/notifications/unread-count').expect(401);
      await api(null).post('/notifications/read-all').expect(401);
      await api(null).post(`/notifications/${randomUUID()}/read`).expect(401);
    });

    it("never shows, reads or pages through another user's notifications", async () => {
      const x = await registerUser('privx');
      const o = await registerUser('privo');
      const nosy = await registerUser('nosy');
      await challenge(x, o, false);
      const theirs = (await inboxOf(o)).items[0].id as string;

      expect(await inboxOf(nosy)).toEqual({ items: [], nextCursor: null });
      await api(nosy).post(`/notifications/${theirs}/read`).expect(404);
      const readAll = await api(nosy)
        .post('/notifications/read-all')
        .expect(200);
      expect(readAll.body).toEqual({ updated: 0 });
      // Someone else's id as a cursor reveals nothing.
      const paged = await api(nosy)
        .get(`/notifications?cursor=${theirs}`)
        .expect(200);
      expect(paged.body).toEqual({ items: [], nextCursor: null });
      expect(await unread(o)).toBe(1);
      await api(nosy).post('/notifications/not-a-uuid/read').expect(400);
      await api(nosy).get('/notifications?limit=500').expect(400);
    });
  });

  describe('pagination and unread counts', () => {
    it('pages newest first and counts, marks one and all read', async () => {
      const me = await registerUser('pageme');
      for (let i = 0; i < 5; i++) {
        const other = await registerUser(`pageo${i}`);
        await challenge(other, me, false);
      }
      expect(await unread(me)).toBe(5);

      const page1 = await api(me).get('/notifications?limit=2').expect(200);
      expect(page1.body.items).toHaveLength(2);
      const page2 = await api(me)
        .get(`/notifications?limit=2&cursor=${page1.body.nextCursor}`)
        .expect(200);
      const page3 = await api(me)
        .get(`/notifications?limit=2&cursor=${page2.body.nextCursor}`)
        .expect(200);
      expect(page3.body.items).toHaveLength(1);
      expect(page3.body.nextCursor).toBeNull();
      const all = [
        ...page1.body.items,
        ...page2.body.items,
        ...page3.body.items,
      ];
      expect(new Set(all.map((n: { id: string }) => n.id)).size).toBe(5);
      const times = all.map((n: { createdAt: string }) =>
        Date.parse(n.createdAt),
      );
      expect([...times].sort((p, q) => q - p)).toEqual(times);

      await api(me).post(`/notifications/${all[0].id}/read`).expect(204);
      await api(me).post(`/notifications/${all[0].id}/read`).expect(204);
      expect(await unread(me)).toBe(4);
      expect((await inboxOf(me)).items[0].read).toBe(true);

      const res = await api(me).post('/notifications/read-all').expect(200);
      expect(res.body).toEqual({ updated: 4 });
      expect(await unread(me)).toBe(0);
    });
  });

  describe('blocked users and suspended accounts', () => {
    it("hides and stops counting a blocked player's notifications, either way", async () => {
      const me = await registerUser('blkme');
      const blocked = await registerUser('blkthem');
      const blocker = await registerUser('blkby');
      await challenge(blocked, me, false);
      await challenge(blocker, me, false);
      expect(await unread(me)).toBe(2);

      await api(me).post('/blocks', { userId: blocked.userId });
      await api(blocker).post('/blocks', { userId: me.userId });

      expect(await unread(me)).toBe(0);
      expect(await inboxOf(me)).toEqual({ items: [], nextCursor: null });
    });

    it("keeps a suspended player's notifications to others, without naming them", async () => {
      const me = await registerUser('susme');
      const other = await registerUser('susother');
      await api(other)
        .post('/friends/requests', { userId: me.userId })
        .expect(201);
      await prisma.user.update({
        where: { id: other.userId },
        data: { status: 'SUSPENDED' },
      });
      const items = (await inboxOf(me)).items;
      expect(items).toEqual([
        expect.objectContaining({
          kind: 'FRIEND_REQUEST_RECEIVED',
          actor: null,
        }),
      ]);
      // And the suspended player cannot read their own inbox.
      await api(other).get('/notifications').expect(401);
    });
  });

  describe('duplicate prevention under concurrency', () => {
    it('the same match result written by concurrent transactions yields one row per player', async () => {
      const x = await registerUser('dupx');
      const o = await registerUser('dupo');
      const { matchId } = await challenge(x, o, true);
      await api(x)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);

      // Three more transactions deliver the same result at the same time.
      const written = await Promise.all(
        [1, 2, 3].map(() =>
          prisma.$transaction((tx) =>
            inbox.writeMatchResultInTx(tx, matchId as string),
          ),
        ),
      );
      // The original already exists: none of them inserted anything.
      expect(written.flat()).toHaveLength(0);
      for (const u of [x, o]) {
        expect(
          await prisma.inboxNotification.count({
            where: { userId: u.userId, kind: 'MATCH_RESULT', matchId },
          }),
        ).toBe(1);
      }
    });

    it('concurrent first deliveries of one event insert exactly one row, returned to one writer', async () => {
      const x = await registerUser('dupfx');
      const o = await registerUser('dupfo');
      const item = {
        userId: o.userId,
        kind: 'CHALLENGE_RECEIVED' as const,
        dedupeKey: `test:${randomUUID()}`,
        actorUserId: x.userId,
      };
      const written = await Promise.all(
        [1, 2, 3, 4].map(() =>
          prisma.$transaction((tx) => inbox.writeInTx(tx, [item])),
        ),
      );
      expect(written.flat()).toHaveLength(1);
      expect(
        await prisma.inboxNotification.count({
          where: { userId: o.userId, dedupeKey: item.dedupeKey },
        }),
      ).toBe(1);
    });
  });

  describe('independent concurrent actions', () => {
    it('five challenges sent at once all reach the recipient', async () => {
      const me = await registerUser('concme');
      const senders = await Promise.all(
        [0, 1, 2, 3, 4].map((i) => registerUser(`concs${i}`)),
      );
      await Promise.all(
        senders.map((s) =>
          api(s)
            .post('/challenges', {
              gameId: 'tic_tac_toe',
              opponentUserId: me.userId,
            })
            .expect(201),
        ),
      );
      expect(await unread(me)).toBe(5);
      const actors = (await inboxOf(me)).items.map(
        (n) => (n.actor as { id: string }).id,
      );
      expect(new Set(actors)).toEqual(new Set(senders.map((s) => s.userId)));
    });

    it('friend requests to five players at once each reach their own recipient', async () => {
      const sender = await registerUser('concf');
      const recipients = await Promise.all(
        [0, 1, 2, 3, 4].map((i) => registerUser(`concr${i}`)),
      );
      await Promise.all(
        recipients.map((r) =>
          api(sender)
            .post('/friends/requests', { userId: r.userId })
            .expect(201),
        ),
      );
      for (const r of recipients) {
        expect((await inboxOf(r)).items).toEqual([
          expect.objectContaining({
            kind: 'FRIEND_REQUEST_RECEIVED',
            actor: expect.objectContaining({ id: sender.userId }),
          }),
        ]);
      }
    });
  });

  describe('transactional reliability (ADR-033)', () => {
    /** A real PostgreSQL trigger, so the failure happens inside the real transaction. */
    async function withTrigger(
      table: string,
      condition: string,
      run: () => Promise<void>,
    ) {
      const name = `test_fail_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN IF ${condition} THEN RAISE EXCEPTION 'simulated failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`,
      );
      try {
        await run();
      } finally {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS ${name} ON ${table}`,
        );
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}()`);
      }
    }

    it('survives a crash right after commit: the notifications are there after a restart', async () => {
      const x = await registerUser('crashx');
      const o = await registerUser('crasho');
      const f = await registerUser('crashf');
      // "Crash" at the first thing that runs after each commit.
      const crash = () =>
        vi
          .spyOn(inbox, 'pushCreated')
          .mockRejectedValue(new Error('simulated crash after commit'));

      crash();
      const friendRequest = await api(f).post('/friends/requests', {
        userId: x.userId,
      });
      expect(friendRequest.status).toBe(500);
      const created = await api(x).post('/challenges', {
        gameId: 'tic_tac_toe',
        opponentUserId: o.userId,
      });
      expect(created.status).toBe(500);
      const pending = await prisma.challenge.findFirstOrThrow({
        where: { challengerId: x.userId, opponentId: o.userId },
      });
      expect(
        (await api(o).post(`/challenges/${pending.id}/accept`)).status,
      ).toBe(500);
      const match = await prisma.match.findFirstOrThrow({
        where: { players: { some: { userId: x.userId } } },
      });
      expect(
        (
          await api(x).post(`/matches/${match.id}/commands`, {
            commandId: randomUUID(),
            type: 'RESIGN',
            payload: {},
          })
        ).status,
      ).toBe(500);

      // Restart: a new process over the same database.
      await restartApp();

      const kinds = async (u: TestUser) =>
        (await inboxOf(u)).items.map((n) => n.kind).sort();
      expect(await kinds(x)).toEqual(
        [
          'CHALLENGE_ACCEPTED',
          'FRIEND_REQUEST_RECEIVED',
          'MATCH_RESULT',
        ].sort(),
      );
      expect(await kinds(o)).toEqual(
        ['CHALLENGE_RECEIVED', 'MATCH_RESULT'].sort(),
      );
      expect(await unread(x)).toBe(3);
    });

    it('survives a crash after a turn timeout or a disconnect ends the match', async () => {
      const crash = () =>
        vi
          .spyOn(inbox, 'pushCreated')
          .mockRejectedValue(new Error('simulated crash after commit'));
      const t1 = await registerUser('crtox');
      const t2 = await registerUser('crtoo');
      const timedOut = await challenge(t1, t2, true);
      const d1 = await registerUser('crdcx');
      const d2 = await registerUser('crdco');
      const disconnected = await challenge(d1, d2, true);

      crash();
      await prisma.match.update({
        where: { id: timedOut.matchId },
        data: { turnDeadlineAt: new Date(Date.now() - 1000) },
      });
      await expect(
        matchTimeoutService.processTurnTimeout(timedOut.matchId as string),
      ).rejects.toThrow('simulated crash');
      await prisma.matchPlayer.update({
        where: {
          matchId_userId: {
            matchId: disconnected.matchId as string,
            userId: d2.userId,
          },
        },
        data: { disconnectedAt: new Date(Date.now() - 60 * 60 * 1000) },
      });
      await matchTimeoutService.sweep().catch(() => {});

      await restartApp();
      for (const [u, matchId] of [
        [t1, timedOut.matchId],
        [t2, timedOut.matchId],
        [d1, disconnected.matchId],
        [d2, disconnected.matchId],
      ] as const) {
        expect(
          (await inboxOf(u)).items.filter(
            (n) => n.kind === 'MATCH_RESULT' && n.matchId === matchId,
          ),
        ).toHaveLength(1);
      }
    });

    it('an action whose transaction rolls back leaves no notification', async () => {
      const x = await registerUser('rbx');
      const o = await registerUser('rbo');
      const { matchId } = await challenge(x, o, true);
      const commandId = randomUUID();

      // The command row is the last write in the transaction, after the
      // result notifications: failing it rolls everything back.
      await withTrigger(
        'match_commands',
        `NEW."id" = '${commandId}'`,
        async () => {
          const res = await api(x).post(`/matches/${matchId}/commands`, {
            commandId,
            type: 'RESIGN',
            payload: {},
          });
          expect(res.status).toBeGreaterThanOrEqual(500);
        },
      );

      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(match.status).toBe('ACTIVE');
      expect(
        await prisma.inboxNotification.count({
          where: { matchId, kind: 'MATCH_RESULT' },
        }),
      ).toBe(0);
    });

    it('a failed notification insert never breaks the action', async () => {
      const x = await registerUser('insx');
      const o = await registerUser('inso');
      const pushes = vi.spyOn(emitter, 'emitToUser');

      await withTrigger(
        'inbox_notifications',
        `NEW."userId" IN ('${x.userId}', '${o.userId}')`,
        async () => {
          const { matchId } = await challenge(x, o, true);
          await api(x)
            .post(`/matches/${matchId}/commands`, {
              commandId: randomUUID(),
              type: 'RESIGN',
              payload: {},
            })
            .expect(200);
          const match = await prisma.match.findUniqueOrThrow({
            where: { id: matchId },
          });
          expect(match).toMatchObject({
            status: 'COMPLETED',
            winnerUserId: o.userId,
            terminationReason: 'RESIGNATION',
          });
        },
      );

      expect(
        await prisma.inboxNotification.count({
          where: { userId: { in: [x.userId, o.userId] } },
        }),
      ).toBe(0);
      expect(
        pushes.mock.calls.filter((c) => c[1] === 'notification:new'),
      ).toHaveLength(0);
      // The other realtime events still went out.
      expect(pushes.mock.calls.some((c) => c[1] === 'challenge:resolved')).toBe(
        true,
      );
    });

    it('pushes nothing to a suspended recipient, but still records it', async () => {
      const x = await registerUser('l2x');
      const o = await registerUser('l2o');
      const { matchId } = await challenge(x, o, true);
      await prisma.user.update({
        where: { id: o.userId },
        data: { status: 'SUSPENDED' },
      });
      const pushes: string[] = [];
      vi.spyOn(emitter, 'emitToUser').mockImplementation((userId, event) => {
        if (event === 'notification:new') pushes.push(userId);
      });
      await api(x)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);

      expect(pushes).toEqual([x.userId]);
      expect(
        await prisma.inboxNotification.count({
          where: { userId: o.userId, matchId, kind: 'MATCH_RESULT' },
        }),
      ).toBe(1);
    });
  });
});
