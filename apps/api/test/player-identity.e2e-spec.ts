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
 * Player identity against the real API and PostgreSQL (Phase 14.1 - ADR-031):
 * editing your own display name and preset avatar, the validation and
 * authorization around it, and player names in match responses following
 * the same block rules as player summaries.
 */
type TestUser = { accessToken: string; userId: string; username: string };

describe('Player identity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
  }, 30000);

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
    await prisma.userBlock.deleteMany({
      where: {
        OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }],
      },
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

  const patch = (user: TestUser | null, body: unknown) => {
    const req = request(app.getHttpServer()).patch('/api/v1/users/me/profile');
    if (user) req.set('Authorization', `Bearer ${user.accessToken}`);
    return req.send(body as object);
  };

  async function createMatch(x: TestUser, o: TestUser): Promise<string> {
    const challenge = await request(app.getHttpServer())
      .post('/api/v1/challenges')
      .set('Authorization', `Bearer ${x.accessToken}`)
      .send({ gameId: 'tic_tac_toe', opponentUserId: o.userId })
      .expect(201);
    const accepted = await request(app.getHttpServer())
      .post(`/api/v1/challenges/${challenge.body.id}/accept`)
      .set('Authorization', `Bearer ${o.accessToken}`)
      .expect(200);
    return accepted.body.matchId as string;
  }

  describe('editing your own profile', () => {
    it('sets a display name and a preset avatar, shown everywhere', async () => {
      const me = await registerUser('pidset');
      const res = await patch(me, {
        displayName: '  Ada   Lovelace ',
        avatarKey: 'rocket',
      }).expect(200);
      expect(res.body).toEqual({
        id: me.userId,
        username: me.username,
        displayName: 'Ada Lovelace',
        avatarKey: 'rocket',
      });

      const meRes = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${me.accessToken}`)
        .expect(200);
      expect(meRes.body).toMatchObject({
        displayName: 'Ada Lovelace',
        avatarKey: 'rocket',
      });
      expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');

      const viewer = await registerUser('pidview');
      const profile = await request(app.getHttpServer())
        .get(`/api/v1/users/${me.userId}/profile`)
        .set('Authorization', `Bearer ${viewer.accessToken}`)
        .expect(200);
      expect(profile.body).toMatchObject({
        displayName: 'Ada Lovelace',
        avatarKey: 'rocket',
      });
      const summaries = await request(app.getHttpServer())
        .get(`/api/v1/users/summaries?ids=${me.userId}`)
        .set('Authorization', `Bearer ${viewer.accessToken}`)
        .expect(200);
      expect(summaries.body.items).toEqual([
        {
          id: me.userId,
          username: me.username,
          displayName: 'Ada Lovelace',
          avatarKey: 'rocket',
        },
      ]);
    });

    it('reserves staff terms only as whole words', async () => {
      const me = await registerUser('pidres');
      for (const reserved of ['admin.team', 'PlayLe_Support', 'my-system']) {
        await patch(me, { displayName: reserved }).expect(400);
      }
      for (const fine of ['Supporter', 'Administrator', 'Systematic Kofi']) {
        const res = await patch(me, { displayName: fine }).expect(200);
        expect(res.body.displayName).toBe(fine);
      }
      // Names in scripts with combining marks are letters too.
      const hindi = 'प्रिया';
      const res = await patch(me, { displayName: hindi }).expect(200);
      expect(res.body.displayName).toBe(hindi);
    });

    it('changes only the fields given; null or blank clears', async () => {
      const me = await registerUser('pidpart');
      await patch(me, { displayName: 'First Name', avatarKey: 'star' }).expect(
        200,
      );
      const avatarOnly = await patch(me, { avatarKey: 'moon' }).expect(200);
      expect(avatarOnly.body).toMatchObject({
        displayName: 'First Name',
        avatarKey: 'moon',
      });
      const cleared = await patch(me, {
        displayName: '   ',
        avatarKey: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({
        displayName: null,
        avatarKey: null,
      });
      const nulled = await patch(me, { displayName: 'Back Again' }).expect(200);
      expect(nulled.body.displayName).toBe('Back Again');
      await patch(me, { displayName: null }).expect(200);
    });

    it.each<[object, string]>([
      [{ displayName: 'a' }, 'too short'],
      [{ displayName: 'x'.repeat(31) }, 'too long'],
      [{ displayName: 'hi 😀' }, 'emoji'],
      [{ displayName: 'zero​width' }, 'zero-width character'],
      [{ displayName: '<b>bold</b>' }, 'markup'],
      [{ displayName: 'PlayLe Support' }, 'reserved'],
      [{ displayName: 'the admin' }, 'reserved'],
      [{ displayName: 42 }, 'not a string'],
      [{ avatarKey: 'unicorn' }, 'unknown avatar'],
      [{ avatarKey: 'https://example.com/me.png' }, 'an image URL'],
      [
        { avatarUrl: 'https://example.com/me.png' },
        'uploads are not supported',
      ],
      [{}, 'nothing to update'],
    ])('rejects %j (%s) and changes nothing', async (body: object) => {
      const me = await registerUser('pidbad');
      await patch(me, { displayName: 'Kept Name', avatarKey: 'sun' }).expect(
        200,
      );
      await patch(me, body).expect(400);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: me.userId },
      });
      expect(row.displayName).toBe('Kept Name');
      expect(row.avatarKey).toBe('sun');
      expect(row.avatarUrl).toBeNull();
    });
  });

  describe('authorization', () => {
    it('requires a signed-in user', async () => {
      await patch(null, { displayName: 'Nobody' }).expect(401);
    });

    it('cannot edit another user: no id is accepted, and no such route exists', async () => {
      const me = await registerUser('pidme');
      const other = await registerUser('pidother');
      await patch(other, { displayName: 'Their Name' }).expect(200);

      // A user id in the body is an unexpected field.
      await patch(me, { userId: other.userId, displayName: 'Hijack' }).expect(
        400,
      );
      await patch(me, { id: other.userId, displayName: 'Hijack' }).expect(400);
      // There is no per-user edit route.
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${other.userId}/profile`)
        .set('Authorization', `Bearer ${me.accessToken}`)
        .send({ displayName: 'Hijack' })
        .expect(404);
      // Editing your own profile never touches anyone else's.
      await patch(me, { displayName: 'Mine Only' }).expect(200);

      const row = await prisma.user.findUniqueOrThrow({
        where: { id: other.userId },
      });
      expect(row.displayName).toBe('Their Name');
    });
  });

  describe('player names in match data', () => {
    it('labels every player in a match and in match history', async () => {
      const x = await registerUser('pidmx');
      const o = await registerUser('pidmo');
      await patch(x, { displayName: 'Xavier', avatarKey: 'bolt' }).expect(200);
      const matchId = await createMatch(x, o);

      const match = await request(app.getHttpServer())
        .get(`/api/v1/matches/${matchId}`)
        .set('Authorization', `Bearer ${o.accessToken}`)
        .expect(200);
      const bySeat = [...match.body.players].sort(
        (a: { seat: number }, b: { seat: number }) => a.seat - b.seat,
      );
      expect(bySeat).toEqual([
        {
          userId: x.userId,
          seat: 0,
          connected: true,
          username: x.username,
          displayName: 'Xavier',
          avatarKey: 'bolt',
        },
        {
          userId: o.userId,
          seat: 1,
          connected: true,
          username: o.username,
          displayName: null,
          avatarKey: null,
        },
      ]);

      const history = await request(app.getHttpServer())
        .get('/api/v1/matches')
        .set('Authorization', `Bearer ${x.accessToken}`)
        .expect(200);
      const listed = history.body.items.find(
        (m: { id: string }) => m.id === matchId,
      );
      expect(
        listed.players.find((p: { userId: string }) => p.userId === o.userId),
      ).toMatchObject({ username: o.username });
    });

    it('does not name a player hidden by a block, in either direction', async () => {
      const x = await registerUser('pidbx');
      const o = await registerUser('pidbo');
      await patch(o, { displayName: 'Olive' }).expect(200);
      const matchId = await createMatch(x, o);
      await request(app.getHttpServer())
        .post('/api/v1/blocks')
        .set('Authorization', `Bearer ${o.accessToken}`)
        .send({ userId: x.userId })
        .expect((res) => expect([200, 201]).toContain(res.status));

      for (const [viewer, other] of [
        [x, o],
        [o, x],
      ] as const) {
        const match = await request(app.getHttpServer())
          .get(`/api/v1/matches/${matchId}`)
          .set('Authorization', `Bearer ${viewer.accessToken}`)
          .expect(200);
        const them = match.body.players.find(
          (p: { userId: string }) => p.userId === other.userId,
        );
        expect(them).toMatchObject({
          username: null,
          displayName: null,
          avatarKey: null,
        });
        const self = match.body.players.find(
          (p: { userId: string }) => p.userId === viewer.userId,
        );
        expect(self.username).toBe(viewer.username);
      }
    });
  });
});
