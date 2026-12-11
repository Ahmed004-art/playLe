import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../auth/password.service.js';
import { MfaService } from '../mfa/mfa.service.js';
import { AdminAuditService } from '../audit/admin-audit.service.js';
import { MatchmakingService } from '../matchmaking/matchmaking.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { FINANCIAL_TRANSACTION_OPTIONS } from '../common/prisma-transaction.constants.js';

/**
 * Everything that must be resolved before an account can be deleted
 * (ADR-038). Money and open play are never abandoned by a deletion.
 */
export const ACCOUNT_DELETION_BLOCKERS = [
  'WALLET_BALANCE',
  'PENDING_DEPOSIT',
  'WITHDRAWAL_IN_PROGRESS',
  'OPEN_MATCH',
  'OPEN_STAKE',
  'OPEN_DISPUTE',
  'RESPONSIBLE_GAMING_RESTRICTION',
] as const;
export type AccountDeletionBlocker = (typeof ACCOUNT_DELETION_BLOCKERS)[number];

/** Shown when deletion is refused, with the blockers appended. */
const BLOCKED_MESSAGE =
  'Your account cannot be deleted yet. Resolve these first:';

/** Where a deleted account's email points: a reserved, undeliverable domain. */
export const DELETED_EMAIL_DOMAIN = 'deleted.invalid';

type Client = Prisma.TransactionClient | PrismaService;

interface RequestOrigin {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Account deletion by anonymization (Phase 15 - ADR-038).
 *
 * The `users` row is never removed: the ledger, wallet, deposits,
 * withdrawals, stakes, settlements, disputes, matches and audit log point to
 * it, and financial records must be kept. Instead the account's personal
 * data is erased or replaced, its username is retired for good, every
 * session and personal item is removed, and its status becomes `DELETED` -
 * which every authenticated request, login, refresh, profile, lookup and
 * summary already treats as "not an active player".
 *
 * Kept, under the anonymous id: financial and match records, disputes,
 * reports, quick-chat messages (catalog ids only), responsible-gaming
 * restrictions (a self-exclusion is never lifted by deleting), audit logs,
 * and - until the legal retention period is confirmed - the date of birth
 * and past withdrawals' payout details.
 *
 * Deletion is refused while money or play is open: a wallet balance (held or
 * available), a pending deposit, a withdrawal in progress, an open match or
 * stake, or an open dispute on one of the player's matches. A player may also
 * not delete their own account during an active self-exclusion or cooling-off
 * (owner decision, 2026-12-11): deleting frees the email and phone, so it
 * would otherwise be a way round the restriction by registering again. An
 * admin can still delete such an account, with a recorded reason.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly mfa: MfaService,
    private readonly audit: AdminAuditService,
    private readonly matchmaking: MatchmakingService,
    private readonly presence: PresenceService,
    private readonly emitter: RealtimeEmitterService,
  ) {}

  /** What still prevents deleting [userId]'s account (empty when nothing). */
  async blockersFor(
    userId: string,
    client: Client = this.prisma,
    options: { includeRestrictions?: boolean } = {},
  ): Promise<AccountDeletionBlocker[]> {
    const { includeRestrictions = true } = options;
    const now = new Date();
    const [
      wallet,
      deposits,
      withdrawals,
      matches,
      stakes,
      disputes,
      restrictions,
    ] = await Promise.all([
      client.wallet.findUnique({
        where: { userId },
        select: { availableBalanceMinor: true, heldBalanceMinor: true },
      }),
      client.deposit.count({ where: { userId, status: 'PENDING' } }),
      client.withdrawal.count({
        where: {
          userId,
          status: { in: ['PENDING_REVIEW', 'APPROVED', 'PROCESSING'] },
        },
      }),
      client.matchPlayer.count({
        where: {
          userId,
          match: { status: { in: ['WAITING', 'READY', 'ACTIVE'] } },
        },
      }),
      client.matchStakePlayer.count({
        where: {
          userId,
          matchStake: {
            status: {
              in: ['PENDING', 'HELD', 'ACTIVE', 'SETTLING', 'DISPUTED'],
            },
          },
        },
      }),
      client.dispute.count({
        where: {
          status: { in: ['OPEN', 'UNDER_REVIEW'] },
          match: { players: { some: { userId } } },
        },
      }),
      includeRestrictions
        ? client.responsibleGamingRestriction.count({
            where: {
              userId,
              type: { in: ['SELF_EXCLUSION', 'COOLING_OFF'] },
              status: 'ACTIVE',
              OR: [{ endsAt: null }, { endsAt: { gt: now } }],
            },
          })
        : Promise.resolve(0),
    ]);

    const blockers: AccountDeletionBlocker[] = [];
    if (
      wallet &&
      (wallet.availableBalanceMinor !== 0n || wallet.heldBalanceMinor !== 0n)
    ) {
      blockers.push('WALLET_BALANCE');
    }
    if (deposits > 0) blockers.push('PENDING_DEPOSIT');
    if (withdrawals > 0) blockers.push('WITHDRAWAL_IN_PROGRESS');
    if (matches > 0) blockers.push('OPEN_MATCH');
    if (stakes > 0) blockers.push('OPEN_STAKE');
    if (disputes > 0) blockers.push('OPEN_DISPUTE');
    if (restrictions > 0) blockers.push('RESPONSIBLE_GAMING_RESTRICTION');
    return blockers;
  }

  /** `GET /me/account-deletion`. */
  async eligibility(user: User): Promise<{
    eligible: boolean;
    blockers: AccountDeletionBlocker[];
    mfaRequired: boolean;
  }> {
    const [blockers, mfaRequired] = await Promise.all([
      this.blockersFor(user.id),
      this.mfa.isEnrolled(user.id),
    ]);
    return { eligible: blockers.length === 0, blockers, mfaRequired };
  }

  /**
   * `POST /me/account-deletion`: the signed-in player deletes their own
   * account, confirming with their password (and an authenticator code when
   * two-step verification is on).
   */
  async deleteOwnAccount(
    user: User,
    password: string,
    mfaCode: string | undefined,
    origin: RequestOrigin,
  ): Promise<void> {
    if (user.role !== 'USER') {
      throw new ForbiddenException('This account cannot be deleted here');
    }
    // 403, not 401: a wrong password must not look like an expired session.
    const passwordOk = await this.passwords.verify(user.passwordHash, password);
    if (!passwordOk) {
      throw new ForbiddenException('Password is incorrect');
    }
    if (await this.mfa.isEnrolled(user.id)) {
      if (!mfaCode || !(await this.mfa.verifyCurrentCode(user.id, mfaCode))) {
        throw new ForbiddenException(
          'Enter a current code from your authenticator app',
        );
      }
    }

    await this.anonymize(user.id, {
      allowedStatuses: ['ACTIVE'],
      restrictionsBlock: true,
      auditAdminId: user.id,
      reason: 'Deleted by the player',
      origin,
    });
  }

  /**
   * `POST /admin/users/:id/delete`: an admin deletes a player's account on
   * their request (e.g. a request received through the web page by someone
   * who can no longer sign in). Same checks; recorded with the reason.
   */
  async deleteByAdmin(
    admin: User,
    userId: string,
    reason: string,
    origin: RequestOrigin,
  ): Promise<void> {
    if (userId === admin.id) {
      throw new ForbiddenException('You cannot delete your own account here');
    }
    await this.anonymize(userId, {
      allowedStatuses: ['ACTIVE', 'SUSPENDED', 'DISABLED'],
      // The restriction row itself is kept either way; an admin acting on a
      // recorded request (e.g. a legal one) is not blocked by it.
      restrictionsBlock: false,
      auditAdminId: admin.id,
      reason,
      origin,
    });
  }

  private async anonymize(
    userId: string,
    options: {
      allowedStatuses: Array<'ACTIVE' | 'SUSPENDED' | 'DISABLED'>;
      restrictionsBlock: boolean;
      auditAdminId: string;
      reason: string;
      origin: RequestOrigin;
    },
  ): Promise<void> {
    // An unusable password: a hash of random bytes nobody ever sees.
    const unusableHash = await this.passwords.hash(
      randomBytes(32).toString('hex'),
    );

    const transaction = this.prisma.$transaction(async (tx) => {
      // Lock order: the per-user lock `MatchesService.createMatchGuarded`
      // takes (so no new match can start for this player meanwhile), then
      // the wallet row (as the ledger does), then the user row - the same
      // order as the money transactions. A concurrent challenge accept,
      // friend-request accept or re-block can still form a cycle with the
      // row deletes below; Postgres then aborts one side, and a deletion that
      // loses is reported as a retryable 409 (see the catch below).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      await tx.$executeRaw`SELECT id FROM wallets WHERE "userId" = ${userId} FOR UPDATE`;
      const rows = await tx.$queryRaw<
        { id: string; role: string; status: string; username: string }[]
      >`SELECT id, role::text AS role, status::text AS status, username FROM users WHERE id = ${userId} FOR UPDATE`;
      const target = rows[0];
      if (!target) {
        throw new NotFoundException('User not found');
      }
      if (target.role !== 'USER') {
        throw new ForbiddenException('Only a player account can be deleted');
      }
      if (target.status === 'DELETED') {
        throw new ConflictException('This account is already deleted');
      }
      if (!(options.allowedStatuses as string[]).includes(target.status)) {
        throw new ConflictException('This account cannot be deleted');
      }

      // Re-checked under the locks: nothing can have opened since.
      const blockers = await this.blockersFor(userId, tx, {
        includeRestrictions: options.restrictionsBlock,
      });
      if (blockers.length > 0) {
        // The list is in the message; GET /me/account-deletion returns it
        // as data.
        throw new ConflictException(
          `${BLOCKED_MESSAGE} ${blockers.join(', ')}`,
        );
      }

      const compactId = userId.replace(/-/g, '');
      // skipDuplicates: if a registration ever slipped a retired name through
      // (see AuthService.register), deleting that account must still work.
      await tx.retiredUsername.createMany({
        data: [{ username: target.username }],
        skipDuplicates: true,
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          email: `deleted+${compactId}@${DELETED_EMAIL_DOMAIN}`,
          phoneNumber: null,
          username: `deleted_${compactId}`,
          displayName: null,
          avatarUrl: null,
          avatarKey: null,
          passwordHash: unusableHash,
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
          lastLoginAt: null,
          status: 'DELETED',
          deletedAt: new Date(),
        },
      });

      // Sessions and personal items. Nothing here is a financial record.
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      await tx.verificationChallenge.deleteMany({ where: { userId } });
      await tx.mfaTotpCredential.deleteMany({ where: { userId } });
      await tx.notificationOutbox.deleteMany({ where: { userId } });
      await tx.inboxNotification.deleteMany({ where: { userId } });
      await tx.friendship.deleteMany({
        where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
      });
      await tx.friendRequest.deleteMany({
        where: { OR: [{ requesterId: userId }, { addresseeId: userId }] },
      });
      await tx.userBlock.deleteMany({
        where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      });

      // Pending challenges hold no money; cancel them, as a suspension does.
      const pending = await tx.challenge.findMany({
        where: {
          status: 'PENDING',
          OR: [{ challengerId: userId }, { opponentId: userId }],
        },
        select: { id: true, challengerId: true, opponentId: true },
      });
      if (pending.length > 0) {
        await tx.challenge.updateMany({
          where: { id: { in: pending.map((c) => c.id) }, status: 'PENDING' },
          data: { status: 'CANCELLED', respondedAt: new Date() },
        });
      }

      await this.audit.recordWith(tx, 'USER_DELETED', {
        adminId: options.auditAdminId,
        detail: options.reason,
        targetType: 'USER',
        targetId: userId,
        ...options.origin,
      });
      return pending;
    }, FINANCIAL_TRANSACTION_OPTIONS);
    const cancelled = await transaction.catch(rethrowDeadlockAsConflict);

    // After commit: best-effort side effects that must never undo it.
    await this.matchmaking.leave(userId).catch((error: unknown) => {
      this.logger.warn(
        `Could not remove deleted user ${userId} from matchmaking: ${String(error)}`,
      );
    });
    await this.presence.clear(userId).catch(() => {});
    for (const c of cancelled) {
      for (const participant of [c.challengerId, c.opponentId]) {
        if (participant === userId) continue;
        this.emitter.emitToUser(participant, 'challenge:resolved', {
          challengeId: c.id,
          status: 'CANCELLED',
        });
      }
    }
  }
}

/**
 * A Postgres deadlock (40P01), raw or not, as Prisma reports it, becomes a
 * retryable 409; anything else is rethrown unchanged.
 */
function rethrowDeadlockAsConflict(error: unknown): never {
  if (isDeadlockError(error)) {
    throw new ConflictException(
      'This account changed while it was being deleted. Please try again.',
    );
  }
  throw error;
}

function isDeadlockError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return true;
    const meta = error.meta as { code?: unknown } | undefined;
    return error.code === 'P2010' && meta?.code === '40P01';
  }
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /40P01/.test(error.message)
  );
}
