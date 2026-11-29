import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  InboxNotification,
  InboxNotificationKind,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { ProfilesService } from '../users/profiles.service.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import type { InboxNotificationDto } from './dto/inbox.dto.js';

/** One notification to create (see `InboxService.writeInTx`). */
export interface NewInboxNotification {
  userId: string;
  kind: InboxNotificationKind;
  /** Idempotency key, unique per recipient: the same event twice is one row. */
  dedupeKey: string;
  actorUserId?: string | null;
  matchId?: string | null;
  challengeId?: string | null;
  data?: Record<string, string | number | boolean | null>;
}

/** A match's outcome for one player. */
export type MatchOutcome = 'WON' | 'LOST' | 'DRAW' | 'NO_RESULT';

/**
 * The in-app notification inbox (Phase 14.3 - ADR-033; transactional since
 * Phase 14.3.1).
 *
 * **The inbox table is its own outbox.** A notification is written inside the
 * same database transaction as the action that causes it (`writeInTx`), so
 * the two commit together or not at all: a crash after commit cannot lose the
 * notification, and an action that rolls back leaves none behind. The
 * realtime push happens only after commit (`pushCreated`) and is best-effort:
 * a lost push costs an alert, never the notification.
 *
 * **The insert can never break the action.** It runs under a savepoint: if it
 * fails, only the savepoint is rolled back - PostgreSQL would otherwise abort
 * the whole transaction - and the action carries on without the
 * notification.
 *
 * **Idempotent under concurrency.** Rows are inserted with
 * `ON CONFLICT DO NOTHING` on the unique `(userId, dedupeKey)` index, so the
 * same event delivered twice - in sequence or by two transactions at once -
 * yields one row, and only rows actually inserted are pushed.
 *
 * **Private.** Every read is scoped to the authenticated recipient. Rows
 * store ids and small facts only; the other player's name is resolved at read
 * time through `ProfilesService.getSummaries`, so the block and
 * account-status rules apply. A notification whose actor has a block with the
 * recipient, in either direction, is not shown, counted or pushed.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emitter: RealtimeEmitterService,
    private readonly profiles: ProfilesService,
  ) {}

  // ---- creation (inside the action's transaction) ----------------------------

  /**
   * Inserts `items` in the caller's transaction, under a savepoint, skipping
   * any that already exist. Returns the rows actually inserted, for
   * `pushCreated` after the transaction commits. Never throws.
   */
  async writeInTx(
    tx: Prisma.TransactionClient,
    items: NewInboxNotification[],
  ): Promise<InboxNotification[]> {
    if (items.length === 0) return [];
    await tx.$executeRawUnsafe('SAVEPOINT inbox_write');
    try {
      const rows = await tx.inboxNotification.createManyAndReturn({
        data: items.map((item) => ({
          userId: item.userId,
          kind: item.kind,
          dedupeKey: item.dedupeKey,
          actorUserId: item.actorUserId ?? null,
          matchId: item.matchId ?? null,
          challengeId: item.challengeId ?? null,
          data: item.data ?? {},
        })),
        skipDuplicates: true,
      });
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT inbox_write');
      return rows;
    } catch (error) {
      // Undo only the failed insert; the action's own writes stand.
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT inbox_write');
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT inbox_write');
      this.logger.warn(
        `Could not write ${items.map((i) => i.kind).join(', ')} notifications: ${String(error)}`,
      );
      return [];
    }
  }

  /**
   * A result notification for every player of a finished match, written in
   * the transaction that finished it. Reads the match as that transaction now
   * sees it; never touches stakes or settlement.
   */
  async writeMatchResultInTx(
    tx: Prisma.TransactionClient,
    matchId: string,
  ): Promise<InboxNotification[]> {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: { players: true },
    });
    if (!match || !['COMPLETED', 'ABANDONED'].includes(match.status)) {
      return [];
    }
    const ids = match.players.map((p) => p.userId);
    return this.writeInTx(
      tx,
      ids.map((userId) => {
        const others = ids.filter((id) => id !== userId);
        const outcome: MatchOutcome = match.resultIsDraw
          ? 'DRAW'
          : match.winnerUserId === null
            ? 'NO_RESULT'
            : match.winnerUserId === userId
              ? 'WON'
              : 'LOST';
        return {
          userId,
          kind: 'MATCH_RESULT' as const,
          dedupeKey: `match:${matchId}:result`,
          actorUserId: others.length === 1 ? others[0] : null,
          matchId,
          data: {
            gameId: match.gameId,
            outcome,
            terminationReason: match.terminationReason,
            players: ids.length,
          },
        };
      }),
    );
  }

  // ---- realtime (after commit) -------------------------------------------------

  /**
   * `notification:new` for each row a committed transaction inserted, with
   * the same view the API gives and the new unread count. Best-effort and
   * never throws. Skips a recipient who is not ACTIVE (a suspended player's
   * still-open socket gets nothing) and a notification hidden by a block.
   */
  async pushCreated(rows: InboxNotification[]): Promise<void> {
    if (rows.length === 0) return;
    try {
      const active = new Set(
        (
          await this.prisma.user.findMany({
            where: {
              id: { in: [...new Set(rows.map((r) => r.userId))] },
              status: 'ACTIVE',
            },
            select: { id: true },
          })
        ).map((u) => u.id),
      );
      for (const row of rows) {
        if (!active.has(row.userId)) continue;
        const [view] = await this.toViews(row.userId, [row]);
        if (!view) continue; // Hidden by a block: nothing to show.
        this.emitter.emitToUser(row.userId, 'notification:new', {
          notification: view,
          unreadCount: await this.unreadCount(row.userId),
        });
      }
    } catch (error) {
      this.logger.warn(`Could not push notifications: ${String(error)}`);
    }
  }

  // ---- reading ---------------------------------------------------------------

  /** Users with a block with `userId`, in either direction. */
  private async blockedWith(userId: string): Promise<string[]> {
    const blocks = await this.prisma.userBlock.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    });
    return blocks.map((b) =>
      b.blockerId === userId ? b.blockedId : b.blockerId,
    );
  }

  /** The recipient's visible notifications: theirs, minus blocked actors. */
  private async visibleWhere(
    userId: string,
  ): Promise<Prisma.InboxNotificationWhereInput> {
    const blocked = await this.blockedWith(userId);
    return {
      userId,
      ...(blocked.length > 0 && {
        OR: [{ actorUserId: null }, { actorUserId: { notIn: blocked } }],
      }),
    };
  }

  async list(
    userId: string,
    { cursor, limit }: { cursor?: string; limit: number },
  ): Promise<CursorPage<InboxNotificationDto>> {
    const where = await this.visibleWhere(userId);
    if (cursor) {
      // A cursor is only ever one of the caller's own notifications.
      const own = await this.prisma.inboxNotification.findFirst({
        where: { id: cursor, userId },
        select: { id: true },
      });
      if (!own) return { items: [], nextCursor: null };
    }
    const rows = await this.prisma.inboxNotification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: await this.toViews(userId, page),
      nextCursor: hasMore ? page[page.length - 1].id : null,
    };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prisma.inboxNotification.count({
      where: { ...(await this.visibleWhere(userId)), readAt: null },
    });
  }

  /** Idempotent. 404 for an id that is not the caller's (never 403). */
  async markRead(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.inboxNotification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) return;
    const own = await this.prisma.inboxNotification.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!own) throw new NotFoundException('Notification not found');
  }

  async markAllRead(userId: string): Promise<number> {
    const { count } = await this.prisma.inboxNotification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return count;
  }

  private async toViews(
    userId: string,
    rows: InboxNotification[],
  ): Promise<InboxNotificationDto[]> {
    const actorIds = [
      ...new Set(
        rows.map((r) => r.actorUserId).filter((id): id is string => !!id),
      ),
    ];
    const blocked = new Set(await this.blockedWith(userId));
    const names = new Map(
      (await this.profiles.getSummaries(userId, actorIds)).map((s) => [
        s.id,
        s,
      ]),
    );
    return rows
      .filter((r) => !r.actorUserId || !blocked.has(r.actorUserId))
      .map((r) => {
        const actor = r.actorUserId ? names.get(r.actorUserId) : undefined;
        const data = (r.data ?? {}) as Record<string, unknown>;
        return {
          id: r.id,
          kind: r.kind,
          read: r.readAt !== null,
          createdAt: r.createdAt,
          actor: actor
            ? {
                id: actor.id,
                username: actor.username,
                displayName: actor.displayName,
                avatarKey: actor.avatarKey,
              }
            : null,
          matchId: r.matchId,
          challengeId: r.challengeId,
          gameId: typeof data.gameId === 'string' ? data.gameId : null,
          outcome: typeof data.outcome === 'string' ? data.outcome : null,
          terminationReason:
            typeof data.terminationReason === 'string'
              ? data.terminationReason
              : null,
        };
      });
  }
}
