import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  type InboxNotification,
  type InboxNotificationKind,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { ProfilesService } from '../users/profiles.service.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import type { InboxNotificationDto } from './dto/inbox.dto.js';

/** One notification to create (see `InboxService.notify`). */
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
 * The in-app notification inbox (Phase 14.3 - ADR-033).
 *
 * **Creation never breaks the action that caused it.** Callers invoke
 * `notify` only after their own transaction has committed, and `notify`
 * swallows (and logs) every failure, so a notification problem can never fail
 * or roll back matchmaking, a challenge, a friendship or settlement.
 *
 * **Idempotent.** Each row carries a `dedupeKey` unique per recipient; an
 * event delivered twice (a retried request, a sweep tick and a command racing
 * to finish the same match) hits the unique index and is skipped, and only a
 * row actually created is pushed to the recipient.
 *
 * **Private.** Every read is scoped to the authenticated recipient. Rows
 * store ids and small facts only; the other player's name is resolved at read
 * time through `ProfilesService.getSummaries`, so the block and
 * account-status rules apply. A notification whose actor has a block with the
 * recipient, in either direction, is not shown or counted at all.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emitter: RealtimeEmitterService,
    private readonly profiles: ProfilesService,
  ) {}

  // ---- creation --------------------------------------------------------------

  /** Best-effort and idempotent; never throws. */
  async notify(...items: NewInboxNotification[]): Promise<void> {
    for (const item of items) {
      try {
        const row = await this.prisma.inboxNotification.create({
          data: {
            userId: item.userId,
            kind: item.kind,
            dedupeKey: item.dedupeKey,
            actorUserId: item.actorUserId ?? null,
            matchId: item.matchId ?? null,
            challengeId: item.challengeId ?? null,
            data: item.data ?? {},
          },
        });
        await this.push(row);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue; // Already notified: the event was delivered before.
        }
        this.logger.warn(
          `Could not create ${item.kind} notification for ${item.userId}: ${String(error)}`,
        );
      }
    }
  }

  /**
   * A result notification for every player of a finished match. Reads the
   * match's own stored result; never touches stakes or settlement. Safe to
   * call from every path that ends a match - each player gets one.
   */
  async notifyMatchResult(matchId: string): Promise<void> {
    try {
      const match = await this.prisma.match.findUnique({
        where: { id: matchId },
        include: { players: true },
      });
      if (!match || !['COMPLETED', 'ABANDONED'].includes(match.status)) {
        return;
      }
      const ids = match.players.map((p) => p.userId);
      await this.notify(
        ...ids.map((userId) => {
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
    } catch (error) {
      this.logger.warn(
        `Could not create result notifications for match ${matchId}: ${String(error)}`,
      );
    }
  }

  /** `notification:new` to the recipient, with the same view the API gives. */
  private async push(row: InboxNotification): Promise<void> {
    const [view] = await this.toViews(row.userId, [row]);
    if (!view) return; // Hidden by a block: nothing to show.
    this.emitter.emitToUser(row.userId, 'notification:new', {
      notification: view,
      unreadCount: await this.unreadCount(row.userId),
    });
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
