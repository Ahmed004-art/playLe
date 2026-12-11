import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { User } from '@prisma/client';
import { AccountDeletionService } from './account-deletion.service.js';

// Phase 15 (ADR-038). The database is a fake; test/account-deletion.e2e-spec.ts
// proves the same against PostgreSQL in CI.

const USER_ID = '11111111-1111-4111-8111-111111111111';

const player = (extra: Partial<User> = {}) =>
  ({
    id: USER_ID,
    role: 'USER',
    status: 'ACTIVE',
    username: 'ada_l',
    passwordHash: 'hash',
    ...extra,
  }) as User;

interface Counts {
  available?: bigint;
  held?: bigint;
  deposits?: number;
  withdrawals?: number;
  matches?: number;
  stakes?: number;
  disputes?: number;
  restrictions?: number;
}

function build(
  options: {
    counts?: Counts;
    passwordOk?: boolean;
    mfaEnrolled?: boolean;
    mfaOk?: boolean;
    row?: { role: string; status: string } | null;
    transactionError?: Error;
  } = {},
) {
  const counts = options.counts ?? {};
  const log: string[] = [];
  const client = {
    wallet: {
      findUnique: vi.fn(() =>
        Promise.resolve({
          availableBalanceMinor: counts.available ?? 0n,
          heldBalanceMinor: counts.held ?? 0n,
        }),
      ),
    },
    deposit: { count: vi.fn(() => Promise.resolve(counts.deposits ?? 0)) },
    withdrawal: {
      count: vi.fn(() => Promise.resolve(counts.withdrawals ?? 0)),
    },
    matchPlayer: { count: vi.fn(() => Promise.resolve(counts.matches ?? 0)) },
    matchStakePlayer: {
      count: vi.fn(() => Promise.resolve(counts.stakes ?? 0)),
    },
    dispute: { count: vi.fn(() => Promise.resolve(counts.disputes ?? 0)) },
    responsibleGamingRestriction: {
      count: vi.fn(() => Promise.resolve(counts.restrictions ?? 0)),
    },
  };
  const row =
    options.row === undefined
      ? { role: 'USER', status: 'ACTIVE' }
      : options.row;
  const recorder = (name: string) =>
    vi.fn(() => {
      log.push(name);
      return Promise.resolve({ count: 0 });
    });
  const tx = {
    ...client,
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      log.push(
        sql.includes('pg_advisory_xact_lock') ? 'userLock' : 'walletLock',
      );
      return Promise.resolve(1);
    }),
    $queryRaw: vi.fn(() => {
      log.push('userRowLock');
      return Promise.resolve(
        row ? [{ id: USER_ID, username: 'ada_l', ...row }] : [],
      );
    }),
    retiredUsername: { createMany: recorder('retire') },
    user: { update: recorder('user.update') },
    refreshToken: { deleteMany: recorder('refreshToken') },
    passwordResetToken: { deleteMany: recorder('passwordResetToken') },
    verificationChallenge: { deleteMany: recorder('verificationChallenge') },
    mfaTotpCredential: { deleteMany: recorder('mfa') },
    notificationOutbox: { deleteMany: recorder('outbox') },
    inboxNotification: { deleteMany: recorder('inbox') },
    friendship: { deleteMany: recorder('friendship') },
    friendRequest: { deleteMany: recorder('friendRequest') },
    userBlock: { deleteMany: recorder('userBlock') },
    challenge: {
      findMany: vi.fn(() => Promise.resolve([])),
      updateMany: recorder('challenge.cancel'),
    },
  };
  const prisma = {
    ...client,
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => {
      if (options.transactionError) throw options.transactionError;
      return cb(tx);
    }),
  };
  const passwords = {
    verify: vi.fn(() => Promise.resolve(options.passwordOk ?? true)),
    hash: vi.fn(() => Promise.resolve('unusable-hash')),
  };
  const mfa = {
    isEnrolled: vi.fn(() => Promise.resolve(options.mfaEnrolled ?? false)),
    verifyCurrentCode: vi.fn(() => Promise.resolve(options.mfaOk ?? false)),
  };
  const audit = {
    recordWith: vi.fn(() => {
      log.push('audit');
      return Promise.resolve();
    }),
  };
  const matchmaking = { leave: vi.fn(() => Promise.resolve()) };
  const presence = { clear: vi.fn(() => Promise.resolve()) };
  const emitter = { emitToUser: vi.fn() };
  const service = new AccountDeletionService(
    prisma as never,
    passwords,
    mfa as never,
    audit as never,
    matchmaking as never,
    presence as never,
    emitter as never,
  );
  return { service, prisma, tx, log, passwords, mfa, audit, matchmaking };
}

describe('AccountDeletionService.blockersFor', () => {
  it('is empty when nothing is open', async () => {
    const { service } = build();
    expect(await service.blockersFor(USER_ID)).toEqual([]);
  });

  it('names every open item, in a fixed order', async () => {
    const { service } = build({
      counts: {
        held: 1n,
        deposits: 1,
        withdrawals: 2,
        matches: 1,
        stakes: 1,
        disputes: 1,
        restrictions: 1,
      },
    });
    expect(await service.blockersFor(USER_ID)).toEqual([
      'WALLET_BALANCE',
      'PENDING_DEPOSIT',
      'WITHDRAWAL_IN_PROGRESS',
      'OPEN_MATCH',
      'OPEN_STAKE',
      'OPEN_DISPUTE',
      'RESPONSIBLE_GAMING_RESTRICTION',
    ]);
  });

  it('counts only an active, unexpired self-exclusion or cooling-off', async () => {
    const { service, prisma } = build({ counts: { restrictions: 1 } });
    expect(await service.blockersFor(USER_ID)).toEqual([
      'RESPONSIBLE_GAMING_RESTRICTION',
    ]);
    expect(prisma.responsibleGamingRestriction.count).toHaveBeenCalledWith({
      where: {
        userId: USER_ID,
        type: { in: ['SELF_EXCLUSION', 'COOLING_OFF'] },
        status: 'ACTIVE',
        OR: [{ endsAt: null }, { endsAt: { gt: expect.any(Date) } }],
      },
    });
  });

  it('can leave restrictions out (the admin path)', async () => {
    const { service, prisma } = build({ counts: { restrictions: 1 } });
    expect(
      await service.blockersFor(USER_ID, prisma as never, {
        includeRestrictions: false,
      }),
    ).toEqual([]);
    expect(prisma.responsibleGamingRestriction.count).not.toHaveBeenCalled();
  });

  it('an available balance alone blocks', async () => {
    const { service } = build({ counts: { available: 1n } });
    expect(await service.blockersFor(USER_ID)).toEqual(['WALLET_BALANCE']);
  });
});

describe('AccountDeletionService.deleteOwnAccount', () => {
  it('a wrong password is refused (403) before anything is locked', async () => {
    const { service, prisma } = build({ passwordOk: false });

    await expect(
      service.deleteOwnAccount(player(), 'wrong', undefined, {}),
    ).rejects.toThrow(new ForbiddenException('Password is incorrect'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('with two-step verification on, a missing or wrong code is refused', async () => {
    const missing = build({ mfaEnrolled: true });
    await expect(
      missing.service.deleteOwnAccount(player(), 'pw', undefined, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(missing.prisma.$transaction).not.toHaveBeenCalled();

    const wrong = build({ mfaEnrolled: true, mfaOk: false });
    await expect(
      wrong.service.deleteOwnAccount(player(), 'pw', '123456', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(wrong.mfa.verifyCurrentCode).toHaveBeenCalledWith(USER_ID, '123456');
    expect(wrong.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('with two-step verification on, a correct code goes through', async () => {
    const { service, log } = build({ mfaEnrolled: true, mfaOk: true });
    await service.deleteOwnAccount(player(), 'pw', '123456', {});
    expect(log).toContain('user.update');
  });

  it('an admin or system account cannot use it', async () => {
    const { service, prisma } = build();
    await expect(
      service.deleteOwnAccount(player({ role: 'ADMIN' }), 'pw', undefined, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('locks in the money order - user lock, wallet, user row - before any check or write', async () => {
    const { service, log } = build();

    await service.deleteOwnAccount(player(), 'pw', undefined, {});

    expect(log.slice(0, 3)).toEqual(['userLock', 'walletLock', 'userRowLock']);
    expect(log.indexOf('retire')).toBeGreaterThan(2);
  });

  it('re-checks blockers under the locks and refuses (409) with nothing written', async () => {
    const { service, log } = build({ counts: { deposits: 1 } });

    await expect(
      service.deleteOwnAccount(player(), 'pw', undefined, {}),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(log).not.toContain('user.update');
    expect(log).not.toContain('retire');
    expect(log).not.toContain('audit');
  });

  it('is refused (409) during an active self-exclusion or cooling-off', async () => {
    const { service, log } = build({ counts: { restrictions: 1 } });

    await expect(
      service.deleteOwnAccount(player(), 'pw', undefined, {}),
    ).rejects.toThrow(/RESPONSIBLE_GAMING_RESTRICTION/);
    expect(log).not.toContain('user.update');
  });

  it('a deadlock with a concurrent request becomes a retryable 409', async () => {
    for (const error of [
      new Prisma.PrismaClientKnownRequestError('deadlock', {
        code: 'P2034',
        clientVersion: 'test',
      }),
      new Prisma.PrismaClientKnownRequestError('raw', {
        code: 'P2010',
        clientVersion: 'test',
        meta: { code: '40P01' },
      }),
      new Prisma.PrismaClientUnknownRequestError(
        'ConnectorError(... code: "40P01", message: "deadlock detected" ...)',
        { clientVersion: 'test' },
      ),
    ]) {
      const { service } = build({ transactionError: error });
      await expect(
        service.deleteOwnAccount(player(), 'pw', undefined, {}),
      ).rejects.toThrow(
        new ConflictException(
          'This account changed while it was being deleted. Please try again.',
        ),
      );
    }
    const other = new Error('boom');
    await expect(
      build({ transactionError: other }).service.deleteOwnAccount(
        player(),
        'pw',
        undefined,
        {},
      ),
    ).rejects.toBe(other);
  });

  it('replaces personal data, retires the username, removes personal items, and records it', async () => {
    const { service, tx, audit, matchmaking } = build();

    await service.deleteOwnAccount(player(), 'pw', undefined, {
      ipAddress: '1.2.3.4',
    });

    expect(tx.retiredUsername.createMany).toHaveBeenCalledWith({
      data: [{ username: 'ada_l' }],
      skipDuplicates: true,
    });
    const compact = USER_ID.replace(/-/g, '');
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: expect.objectContaining({
        email: `deleted+${compact}@deleted.invalid`,
        username: `deleted_${compact}`,
        phoneNumber: null,
        displayName: null,
        avatarUrl: null,
        avatarKey: null,
        passwordHash: 'unusable-hash',
        status: 'DELETED',
        deletedAt: expect.any(Date),
      }),
    });
    // The date of birth is kept until the legal retention period is known.
    const data = (
      tx.user.update.mock.calls[0] as unknown as [{ data: object }]
    )[0].data;
    expect(data).not.toHaveProperty('dateOfBirth');
    for (const removed of [
      tx.refreshToken,
      tx.passwordResetToken,
      tx.verificationChallenge,
      tx.mfaTotpCredential,
      tx.notificationOutbox,
      tx.inboxNotification,
      tx.friendship,
      tx.friendRequest,
      tx.userBlock,
    ]) {
      expect(removed.deleteMany).toHaveBeenCalledTimes(1);
    }
    expect(audit.recordWith).toHaveBeenCalledWith(
      tx,
      'USER_DELETED',
      expect.objectContaining({
        adminId: USER_ID,
        targetType: 'USER',
        targetId: USER_ID,
        detail: 'Deleted by the player',
        ipAddress: '1.2.3.4',
      }),
    );
    expect(matchmaking.leave).toHaveBeenCalledWith(USER_ID);
  });
});

describe('AccountDeletionService.deleteByAdmin', () => {
  const admin = player({
    id: '99999999-9999-4999-8999-999999999999',
    role: 'ADMIN',
  });

  it('refuses the admin themselves', async () => {
    const { service } = build();
    await expect(
      service.deleteByAdmin(admin, admin.id, 'reason here', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a non-player account, an unknown id and a deleted account', async () => {
    await expect(
      build({ row: { role: 'ADMIN', status: 'ACTIVE' } }).service.deleteByAdmin(
        admin,
        USER_ID,
        'reason here',
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      build({ row: null }).service.deleteByAdmin(admin, USER_ID, 'r', {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      build({
        row: { role: 'USER', status: 'DELETED' },
      }).service.deleteByAdmin(admin, USER_ID, 'r', {}),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes a suspended player and records the admin and reason', async () => {
    const { service, audit, tx } = build({
      row: { role: 'USER', status: 'SUSPENDED' },
    });

    await service.deleteByAdmin(admin, USER_ID, 'Asked by email', {});

    expect(audit.recordWith).toHaveBeenCalledWith(
      tx,
      'USER_DELETED',
      expect.objectContaining({ adminId: admin.id, detail: 'Asked by email' }),
    );
  });

  it('is not blocked by a self-exclusion (the restriction row is kept)', async () => {
    const { service, log, prisma } = build({ counts: { restrictions: 1 } });

    await service.deleteByAdmin(admin, USER_ID, 'Legal request', {});

    expect(log).toContain('user.update');
    expect(prisma.responsibleGamingRestriction.count).not.toHaveBeenCalled();
  });
});
