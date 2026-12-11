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
import { orderPair } from '../src/blocks/pair-lock.js';
import { generateTotp } from '../src/mfa/totp.util.js';

/**
 * Account deletion by anonymization against the real API and PostgreSQL
 * (Phase 15 - ADR-038): eligibility and every blocker the database can show,
 * confirmation, what is erased and what is kept, that the account can never
 * be used again, the retired username, the admin action and its audit entry.
 */

type TestUser = {
  accessToken: string;
  userId: string;
  username: string;
  email: string;
};

const PASSWORD = 'Passw0rd1';
const REASON = 'Player asked by email to delete their account';

describe('Account deletion (e2e)', { timeout: 30000 }, () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = randomUUID().slice(0, 8);
  /** Every account this suite creates; deleted ones no longer carry runId. */
  const created: string[] = [];
  const usernames: string[] = [];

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
    const userIds = created;
    const matchIds = (
      await prisma.matchPlayer.findMany({
        where: { userId: { in: userIds } },
        select: { matchId: true },
      })
    ).map((m) => m.matchId);
    await prisma.adminAuditLog.deleteMany({
      where: {
        OR: [{ adminId: { in: userIds } }, { targetId: { in: userIds } }],
      },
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
    await prisma.responsibleGamingRestriction.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.deposit.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.withdrawal.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.ledgerEntry.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.retiredUsername.deleteMany({
      where: { username: { in: usernames } },
    });
    await app.close();
  });

  let seq = 0;
  async function registerUser(label: string): Promise<TestUser> {
    seq += 1;
    const username =
      `${label.replace(/[^a-z0-9]/gi, '').slice(0, 5)}${seq}${randomUUID().replace(/-/g, '').slice(0, 8)}`.slice(
        0,
        20,
      );
    const email = `ad-${label}-${seq}-${runId}@example.com`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, username, password: PASSWORD, dateOfBirth: '2000-01-01' })
      .expect(201);
    created.push(res.body.user.id as string);
    usernames.push(username);
    return {
      accessToken: res.body.accessToken,
      userId: res.body.user.id,
      username,
      email,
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

  const as = (user: TestUser | null) => {
    const auth = (r: request.Test) =>
      user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r;
    return {
      get: (path: string) =>
        auth(request(app.getHttpServer()).get(`/api/v1${path}`)),
      post: (path: string, body: object = {}) =>
        auth(request(app.getHttpServer()).post(`/api/v1${path}`)).send(body),
    };
  };

  const eligibility = (u: TestUser) => as(u).get('/me/account-deletion');
  const deleteOwn = (u: TestUser, body: object = { password: PASSWORD }) =>
    as(u).post('/me/account-deletion', body);
  const walletOf = (userId: string) =>
    prisma.wallet.findUniqueOrThrow({ where: { userId } });

  describe('eligibility', () => {
    it('requires authentication', async () => {
      await as(null).get('/me/account-deletion').expect(401);
      await as(null)
        .post('/me/account-deletion', { password: PASSWORD })
        .expect(401);
    });

    it('a new player with nothing open can delete', async () => {
      const a = await registerUser('el');
      const res = await eligibility(a).expect(200);
      expect(res.body).toEqual({
        eligible: true,
        blockers: [],
        mfaRequired: false,
      });
    });

    it('reports every blocker it finds, and deletion is refused with 409 until they are resolved', async () => {
      const a = await registerUser('bl');
      const b = await registerUser('bo');
      const wallet = await walletOf(a.userId);
      // A balance, a pending deposit and a withdrawal under review.
      await prisma.wallet.update({
        where: { id: wallet.id },
        data: { availableBalanceMinor: 500n },
      });
      await prisma.deposit.create({
        data: {
          userId: a.userId,
          walletId: wallet.id,
          amountMinor: 1000n,
          provider: 'MANUAL',
          idempotencyKey: randomUUID(),
        },
      });
      await prisma.withdrawal.create({
        data: {
          userId: a.userId,
          walletId: wallet.id,
          amountMinor: 200n,
          destinationDetails: { phone: '+23276000000' },
          idempotencyKey: randomUUID(),
        },
      });
      // An open (free) match.
      const challenge = await as(a)
        .post('/challenges', {
          gameId: 'tic_tac_toe',
          opponentUserId: b.userId,
        })
        .expect(201);
      await as(b).post(`/challenges/${challenge.body.id}/accept`).expect(200);

      const res = await eligibility(a).expect(200);
      expect(res.body.eligible).toBe(false);
      expect(res.body.blockers).toEqual([
        'WALLET_BALANCE',
        'PENDING_DEPOSIT',
        'WITHDRAWAL_IN_PROGRESS',
        'OPEN_MATCH',
      ]);

      const refused = await deleteOwn(a).expect(409);
      expect(refused.body.message).toContain('WALLET_BALANCE');
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: a.userId },
      });
      expect(after.status).toBe('ACTIVE');
      expect(after.email).toBe(a.email);
      // Still signed in.
      await as(a).get('/auth/me').expect(200);
    });
  });

  describe('confirmation', () => {
    it('a wrong password is a 403 (not a 401) and changes nothing', async () => {
      const a = await registerUser('wp');
      const res = await deleteOwn(a, { password: 'not-the-password1' }).expect(
        403,
      );
      expect(res.body.message).toBe('Password is incorrect');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: a.userId } }))
          .status,
      ).toBe('ACTIVE');
    });

    it('rejects a malformed authenticator code and extra fields', async () => {
      const a = await registerUser('mf');
      await deleteOwn(a, { password: PASSWORD, mfaCode: 'abc' }).expect(400);
      await deleteOwn(a, { password: PASSWORD, extra: true }).expect(400);
    });

    it('an admin account cannot delete itself here', async () => {
      const admin = await registerAdmin('sa');
      await deleteOwn(admin).expect(403);
    });
  });

  describe('a deletion', () => {
    it('erases personal data, keeps financial records, signs out everywhere and retires the username', async () => {
      const a = await registerUser('dl');
      const friend = await registerUser('df');
      const other = await registerUser('do');
      const { low, high } = orderPair(a.userId, friend.userId);
      await prisma.friendship.create({
        data: { userLowId: low, userHighId: high },
      });
      await as(other)
        .post('/friends/requests', { userId: a.userId })
        .expect(201);
      await as(a).post('/blocks', { userId: other.userId }).expect(200);
      const pending = await as(friend)
        .post('/challenges', {
          gameId: 'tic_tac_toe',
          opponentUserId: a.userId,
        })
        .expect(201);
      const walletBefore = await walletOf(a.userId);
      // A completed deposit and withdrawal: financial history to keep.
      await prisma.deposit.create({
        data: {
          userId: a.userId,
          walletId: walletBefore.id,
          amountMinor: 1000n,
          provider: 'MANUAL',
          idempotencyKey: randomUUID(),
          status: 'COMPLETED',
        },
      });
      await prisma.withdrawal.create({
        data: {
          userId: a.userId,
          walletId: walletBefore.id,
          amountMinor: 1000n,
          destinationDetails: { phone: '+23276000001' },
          idempotencyKey: randomUUID(),
          status: 'COMPLETED',
        },
      });

      await deleteOwn(a).expect(204);

      // The account itself.
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: a.userId },
      });
      const compact = a.userId.replace(/-/g, '');
      expect(row).toMatchObject({
        status: 'DELETED',
        email: `deleted+${compact}@deleted.invalid`,
        username: `deleted_${compact}`,
        phoneNumber: null,
        displayName: null,
        avatarKey: null,
        avatarUrl: null,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
        lastLoginAt: null,
      });
      expect(row.deletedAt).toBeInstanceOf(Date);

      // Signed out everywhere, and the old credentials are useless.
      await as(a).get('/auth/me').expect(401);
      expect(
        await prisma.refreshToken.count({ where: { userId: a.userId } }),
      ).toBe(0);
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: a.email, password: PASSWORD })
        .expect(401);

      // Gone for other players.
      await as(friend).get(`/users/${a.userId}/profile`).expect(404);
      await as(friend).get(`/users/lookup?username=${a.username}`).expect(404);
      expect(
        await prisma.friendship.count({
          where: { OR: [{ userLowId: a.userId }, { userHighId: a.userId }] },
        }),
      ).toBe(0);
      expect(
        await prisma.friendRequest.count({
          where: { OR: [{ requesterId: a.userId }, { addresseeId: a.userId }] },
        }),
      ).toBe(0);
      expect(
        await prisma.userBlock.count({
          where: { OR: [{ blockerId: a.userId }, { blockedId: a.userId }] },
        }),
      ).toBe(0);
      expect(
        (
          await prisma.challenge.findUniqueOrThrow({
            where: { id: pending.body.id },
          })
        ).status,
      ).toBe('CANCELLED');

      // Financial records kept, under the anonymous id.
      expect((await walletOf(a.userId)).id).toBe(walletBefore.id);
      expect(await prisma.deposit.count({ where: { userId: a.userId } })).toBe(
        1,
      );
      expect(
        await prisma.withdrawal.count({ where: { userId: a.userId } }),
      ).toBe(1);

      // Recorded, and the old username can never be registered again.
      const audit = await prisma.adminAuditLog.findFirstOrThrow({
        where: { action: 'USER_DELETED', targetId: a.userId },
      });
      expect(audit).toMatchObject({
        adminId: a.userId,
        targetType: 'USER',
        detail: 'Deleted by the player',
      });
      expect(
        await prisma.retiredUsername.findUnique({
          where: { username: a.username },
        }),
      ).not.toBeNull();
      const reuse = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: `ad-reuse-${runId}@example.com`,
          username: a.username,
          password: PASSWORD,
          dateOfBirth: '2000-01-01',
        })
        .expect(409);
      expect(reuse.body.message).toBe(
        'An account with this username already exists',
      );
      // The email address itself is free to register again.
      const again = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: a.email,
          username: `re${randomUUID().replace(/-/g, '').slice(0, 10)}`,
          password: PASSWORD,
          dateOfBirth: '2000-01-01',
        })
        .expect(201);
      created.push(again.body.user.id as string);
      usernames.push(again.body.user.username as string);
    });
  });

  describe('responsible-gaming restrictions', () => {
    it('a self-excluded player cannot delete their own account; an admin can, and the restriction is kept', async () => {
      const a = await registerUser('se');
      const admin = await registerAdmin('sx');
      await as(a).post('/auth/responsible-gaming/self-exclude').expect(200);

      const res = await eligibility(a).expect(200);
      expect(res.body).toMatchObject({
        eligible: false,
        blockers: ['RESPONSIBLE_GAMING_RESTRICTION'],
      });
      const refused = await deleteOwn(a).expect(409);
      expect(refused.body.message).toContain('RESPONSIBLE_GAMING_RESTRICTION');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: a.userId } }))
          .status,
      ).toBe('ACTIVE');

      await as(admin)
        .post(`/admin/users/${a.userId}/delete`, { reason: REASON })
        .expect(200);
      const kept = await prisma.responsibleGamingRestriction.findMany({
        where: { userId: a.userId },
      });
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({
        type: 'SELF_EXCLUSION',
        status: 'ACTIVE',
      });
    });

    it('an active cooling-off blocks; one that has ended does not', async () => {
      const a = await registerUser('co');
      const restriction = await prisma.responsibleGamingRestriction.create({
        data: {
          userId: a.userId,
          type: 'COOLING_OFF',
          config: {},
          endsAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      expect((await eligibility(a).expect(200)).body.blockers).toEqual([
        'RESPONSIBLE_GAMING_RESTRICTION',
      ]);

      await prisma.responsibleGamingRestriction.update({
        where: { id: restriction.id },
        data: { endsAt: new Date(Date.now() - 1000) },
      });
      expect((await eligibility(a).expect(200)).body).toMatchObject({
        eligible: true,
        blockers: [],
      });
      await deleteOwn(a).expect(204);
    });
  });

  describe('two-step verification', () => {
    it('requires a current authenticator code: missing or wrong is 403, a current one deletes', async () => {
      const a = await registerUser('tf');
      const enroll = await as(a).post('/auth/mfa/enroll').expect(200);
      const secret = enroll.body.secret as string;
      await as(a)
        .post('/auth/mfa/confirm', { code: generateTotp(secret) })
        .expect(200);

      expect((await eligibility(a).expect(200)).body.mfaRequired).toBe(true);
      const missing = await deleteOwn(a).expect(403);
      expect(missing.body.message).toBe(
        'Enter a current code from your authenticator app',
      );
      // Verification also accepts the previous and next 30-second codes, so
      // the wrong code must differ from all three.
      const now = Date.now();
      const nearby = [-1, 0, 1].map((d) =>
        generateTotp(secret, { nowMs: now + d * 30_000 }),
      );
      const wrong = ['000000', '111111', '222222', '333333'].find(
        (c) => !nearby.includes(c),
      )!;
      await deleteOwn(a, { password: PASSWORD, mfaCode: wrong }).expect(403);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: a.userId } }))
          .status,
      ).toBe('ACTIVE');

      await deleteOwn(a, {
        password: PASSWORD,
        mfaCode: generateTotp(secret),
      }).expect(204);
      expect(
        await prisma.mfaTotpCredential.count({ where: { userId: a.userId } }),
      ).toBe(0);
    });
  });

  describe('admin deletion on request', () => {
    it('deletes a suspended player with a recorded reason', async () => {
      const admin = await registerAdmin('aa');
      const target = await registerUser('at');
      await as(admin)
        .post(`/admin/users/${target.userId}/suspend`, { reason: REASON })
        .expect(200);

      const res = await as(admin)
        .post(`/admin/users/${target.userId}/delete`, { reason: REASON })
        .expect(200);

      expect(res.body.status).toBe('DELETED');
      expect(
        await prisma.adminAuditLog.findFirstOrThrow({
          where: { action: 'USER_DELETED', targetId: target.userId },
        }),
      ).toMatchObject({ adminId: admin.userId, detail: REASON });
      await as(admin)
        .post(`/admin/users/${target.userId}/delete`, { reason: REASON })
        .expect(409);
    });

    it('refuses an admin account, the caller themselves, a player with a balance, and a non-admin caller', async () => {
      const admin = await registerAdmin('ab');
      const otherAdmin = await registerAdmin('ac');
      const rich = await registerUser('ar');
      const plain = await registerUser('ap');
      await prisma.wallet.update({
        where: { userId: rich.userId },
        data: { heldBalanceMinor: 100n },
      });

      await as(admin)
        .post(`/admin/users/${otherAdmin.userId}/delete`, { reason: REASON })
        .expect(403);
      await as(admin)
        .post(`/admin/users/${admin.userId}/delete`, { reason: REASON })
        .expect(403);
      const blocked = await as(admin)
        .post(`/admin/users/${rich.userId}/delete`, { reason: REASON })
        .expect(409);
      expect(blocked.body.message).toContain('WALLET_BALANCE');
      await as(plain)
        .post(`/admin/users/${rich.userId}/delete`, { reason: REASON })
        .expect(403);
      await as(admin)
        .post(`/admin/users/${plain.userId}/delete`, { reason: 'short' })
        .expect(400);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: rich.userId } }))
          .status,
      ).toBe('ACTIVE');
    });
  });
});
