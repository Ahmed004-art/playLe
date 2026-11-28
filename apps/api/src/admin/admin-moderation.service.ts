import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { AdminAuditLog, Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminAuditService } from '../audit/admin-audit.service.js';
import { GameRegistry } from '../games/game-registry.service.js';
import { MatchmakingService } from '../matchmaking/matchmaking.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import type {
  AdminAuditLogEntryDto,
  AdminAuditLogQueryDto,
  AdminGameDto,
  AdminUserDetailDto,
  AdminUserSummaryDto,
  AdminUsersQueryDto,
} from './dto/admin-moderation.dto.js';

/** Match statuses that are still in play (the same set matchmaking uses). */
const OPEN_MATCH_STATUSES = ['WAITING', 'READY', 'ACTIVE'] as const;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where an admin request came from, for the audit trail. */
export interface RequestOrigin {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Admin user management and moderation base (Phase 14.2 - ADR-032): user
 * search and details, suspension and reinstatement, game availability, and
 * the audit-log viewer.
 *
 * Moderation never touches money or results: no wallet, ledger, stake,
 * settlement or match-result row is written here. A suspension changes the
 * account status (which every authenticated request, login and refresh
 * already enforce), revokes refresh tokens, takes the player out of the
 * matchmaking queue and cancels their pending challenges - nothing more.
 */
@Injectable()
export class AdminModerationService {
  private readonly logger = new Logger(AdminModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AdminAuditService,
    private readonly gameRegistry: GameRegistry,
    private readonly matchmaking: MatchmakingService,
    private readonly emitter: RealtimeEmitterService,
    private readonly presence: PresenceService,
  ) {}

  // ---- users ---------------------------------------------------------------

  async searchUsers(
    query: AdminUsersQueryDto,
  ): Promise<CursorPage<AdminUserSummaryDto>> {
    const where: Prisma.UserWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.role && { role: query.role }),
      ...(query.q && {
        OR: [
          ...(UUID_PATTERN.test(query.q) ? [{ id: query.q }] : []),
          { username: { contains: query.q, mode: 'insensitive' as const } },
          {
            displayName: { contains: query.q, mode: 'insensitive' as const },
          },
          { email: { contains: query.q, mode: 'insensitive' as const } },
          { phoneNumber: { contains: query.q } },
        ],
      }),
    };
    const users = await this.prisma.user.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = users.length > query.limit;
    const items = hasMore ? users.slice(0, query.limit) : users;
    return {
      items: items.map(toSummary),
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async getUserDetail(
    actingAdminId: string,
    userId: string,
  ): Promise<AdminUserDetailDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const [matchesPlayed, openMatches, history] = await Promise.all([
      this.prisma.matchPlayer.count({ where: { userId } }),
      this.prisma.match.findMany({
        where: {
          status: { in: [...OPEN_MATCH_STATUSES] },
          players: { some: { userId } },
        },
        select: { id: true, gameId: true, status: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.adminAuditLog.findMany({
        where: { targetType: 'USER', targetId: userId },
        include: { admin: { select: { username: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    const protectedReason = this.protectedReasonFor(actingAdminId, user);
    const lastSuspension =
      user.status === 'SUSPENDED'
        ? history.find((h) => h.action === 'USER_SUSPENDED')
        : undefined;

    return {
      ...toSummary(user),
      avatarKey: user.avatarKey,
      emailVerifiedAt: user.emailVerifiedAt,
      phoneVerifiedAt: user.phoneVerifiedAt,
      wallet: user.wallet
        ? {
            currency: user.wallet.currency,
            availableBalanceMinor: user.wallet.availableBalanceMinor.toString(),
            heldBalanceMinor: user.wallet.heldBalanceMinor.toString(),
          }
        : null,
      matchesPlayed,
      openMatches,
      canSuspend: protectedReason === null && user.status === 'ACTIVE',
      protectedReason,
      suspension: lastSuspension
        ? {
            at: lastSuspension.createdAt,
            byAdminId: lastSuspension.adminId,
            reason: lastSuspension.detail,
          }
        : null,
      moderationHistory: history.map(toAuditEntry),
    };
  }

  /**
   * Why `target` may not be suspended by `actingAdminId`, or `null`. The
   * authorization model has a single ADMIN role with no hierarchy, so it does
   * not permit one admin to suspend another (or themselves); the platform's
   * SYSTEM account is never suspendable.
   */
  private protectedReasonFor(
    actingAdminId: string,
    target: User,
  ): string | null {
    if (target.id === actingAdminId)
      return 'You cannot suspend your own account';
    if (target.role === 'SYSTEM')
      return 'The platform system account is protected';
    if (target.role === 'ADMIN')
      return 'Admin accounts cannot be suspended here';
    return null;
  }

  async suspendUser(
    admin: User,
    userId: string,
    reason: string,
    origin: RequestOrigin,
  ): Promise<AdminUserDetailDto> {
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found');
    const protectedReason = this.protectedReasonFor(admin.id, target);
    if (protectedReason) throw new ForbiddenException(protectedReason);

    const cancelledChallenges = await this.prisma.$transaction(async (tx) => {
      // Conditional: only an ACTIVE player is suspended, and two concurrent
      // requests cannot both succeed (the loser sees count 0).
      const { count } = await tx.user.updateMany({
        where: { id: userId, status: 'ACTIVE', role: 'USER' },
        data: { status: 'SUSPENDED' },
      });
      if (count === 0) {
        throw new ConflictException(
          target.status === 'SUSPENDED'
            ? 'This user is already suspended'
            : 'Only an active player can be suspended',
        );
      }
      // Signed-in devices lose their sessions. Access tokens already stop
      // working on the next request (JwtAuthGuard re-reads the status).
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // Pending challenges hold no money; cancel them so none can start a
      // match with a player who cannot play it.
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
      await this.audit.recordWith(tx, 'USER_SUSPENDED', {
        adminId: admin.id,
        detail: reason,
        targetType: 'USER',
        targetId: userId,
        ...origin,
      });
      return pending;
    });

    // After commit: best-effort side effects that must never undo it.
    await this.matchmaking.leave(userId).catch((error: unknown) => {
      this.logger.warn(
        `Could not remove suspended user ${userId} from matchmaking: ${String(error)}`,
      );
    });
    // No longer shown as online to friends (their open socket's heartbeats
    // are refused from now on - see RealtimeGateway).
    await this.presence.clear(userId).catch(() => {});
    for (const c of cancelledChallenges) {
      for (const participant of [c.challengerId, c.opponentId]) {
        this.emitter.emitToUser(participant, 'challenge:resolved', {
          challengeId: c.id,
          status: 'CANCELLED',
        });
      }
    }
    return this.getUserDetail(admin.id, userId);
  }

  async reinstateUser(
    admin: User,
    userId: string,
    reason: string,
    origin: RequestOrigin,
  ): Promise<AdminUserDetailDto> {
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found');

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, status: 'SUSPENDED' },
        data: { status: 'ACTIVE' },
      });
      if (count === 0) {
        throw new ConflictException('This user is not suspended');
      }
      await this.audit.recordWith(tx, 'USER_REINSTATED', {
        adminId: admin.id,
        detail: reason,
        targetType: 'USER',
        targetId: userId,
        ...origin,
      });
    });
    return this.getUserDetail(admin.id, userId);
  }

  // ---- games ---------------------------------------------------------------

  async listGames(): Promise<AdminGameDto[]> {
    const [games, open] = await Promise.all([
      this.prisma.game.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.match.groupBy({
        by: ['gameId'],
        where: { status: { in: [...OPEN_MATCH_STATUSES] } },
        _count: { _all: true },
      }),
    ]);
    const openByGame = new Map(open.map((o) => [o.gameId, o._count._all]));
    return games.map((g) => ({
      id: g.id,
      displayName: g.displayName,
      enabled: g.enabled,
      minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers,
      implemented: this.gameRegistry.has(g.id),
      openMatches: openByGame.get(g.id) ?? 0,
    }));
  }

  /**
   * Flips `Game.enabled` - the existing switch that the catalog, matchmaking,
   * challenges and match creation all check. Disabling stops new matches only;
   * matches already in play continue to the end under the unchanged rules.
   */
  async setGameEnabled(
    admin: User,
    gameId: string,
    enabled: boolean,
    reason: string,
    origin: RequestOrigin,
  ): Promise<AdminGameDto> {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) throw new NotFoundException('Game not found');
    if (enabled && !this.gameRegistry.has(gameId)) {
      throw new BadRequestException(
        'This game is not implemented on this server and cannot be enabled',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.game.updateMany({
        where: { id: gameId, enabled: !enabled },
        data: { enabled },
      });
      if (count === 0) {
        throw new ConflictException(
          enabled
            ? 'This game is already enabled'
            : 'This game is already disabled',
        );
      }
      await this.audit.recordWith(
        tx,
        enabled ? 'GAME_ENABLED' : 'GAME_DISABLED',
        {
          adminId: admin.id,
          detail: reason,
          targetType: 'GAME',
          targetId: gameId,
          ...origin,
        },
      );
    });
    const games = await this.listGames();
    return games.find((g) => g.id === gameId)!;
  }

  // ---- audit log -------------------------------------------------------------

  async listAuditLog(
    query: AdminAuditLogQueryDto,
  ): Promise<CursorPage<AdminAuditLogEntryDto>> {
    if (query.from && query.to && query.from >= query.to) {
      throw new BadRequestException('"from" must be before "to"');
    }
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(query.action && { action: query.action }),
      ...(query.adminId && { adminId: query.adminId }),
      ...(query.targetType && { targetType: query.targetType }),
      ...(query.targetId && { targetId: query.targetId }),
      ...((query.from || query.to) && {
        createdAt: {
          ...(query.from && { gte: query.from }),
          ...(query.to && { lt: query.to }),
        },
      }),
    };
    const rows = await this.prisma.adminAuditLog.findMany({
      where,
      include: { admin: { select: { username: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      items: items.map(toAuditEntry),
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }
}

function toSummary(user: User): AdminUserSummaryDto {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    phoneNumber: user.phoneNumber,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function toAuditEntry(
  row: AdminAuditLog & { admin: { username: string } | null },
): AdminAuditLogEntryDto {
  return {
    id: row.id,
    action: row.action,
    adminId: row.adminId,
    adminUsername: row.admin?.username ?? null,
    targetType: row.targetType,
    targetId: row.targetId,
    detail: row.detail,
    ipAddress: row.ipAddress,
    createdAt: row.createdAt,
  };
}
