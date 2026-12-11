import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type MatchChatMessage } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { GameRegistry } from '../games/game-registry.service.js';
import { supportsElimination } from '../matches/match-elimination.js';
import { BlocksService } from '../blocks/blocks.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { MATCH_TRANSACTION_OPTIONS } from '../common/prisma-transaction.constants.js';
import {
  boundLockWaits,
  isLockTimeoutError,
  rethrowAsBusyIfLockTimeout,
} from '../common/social-lock-timeout.js';
import { QUICK_CHAT_MESSAGES, lookupQuickChat } from './quick-chat-catalog.js';
import {
  toQuickChatMessage,
  type QuickChatMessageDto,
  type QuickChatViewDto,
} from './dto/match-chat.dto.js';

/** At most this many messages per player per match in any 10 seconds. */
export const QUICK_CHAT_BURST_LIMIT = 3;
export const QUICK_CHAT_BURST_WINDOW_MS = 10_000;
/** At most this many messages per player in one match, in total. */
export const QUICK_CHAT_MATCH_LIMIT = 60;
/** How many recent messages `GET /matches/:id/chat` returns. */
export const QUICK_CHAT_HISTORY_LIMIT = 50;

/** The realtime event carrying one message (to each `user:{id}` room). */
export const QUICK_CHAT_EVENT = 'match:chat';

/**
 * Namespace for the two-key `pg_advisory_xact_lock` taken per sender and
 * match, so the rate-limit count and the insert are atomic. Distinct from the
 * pair lock (1201), the friend-slot lock (1202) and the reporter lock (1451).
 */
const CHAT_SENDER_LOCK_NAMESPACE = 1461;

interface MatchForChat {
  id: string;
  gameId: string;
  status: string;
  state: Prisma.JsonValue;
  players: { userId: string; leftAt: Date | null }[];
}

/**
 * Phase 14.6 (ADR-036): in-game quick chat.
 *
 * A message is one row in `match_chat_messages` holding a catalog id. Sending
 * one never reads or writes a match's state, a command, a stake, a
 * settlement, a wallet or the ledger: it only *reads* the match to decide
 * whether the sender may chat, then inserts the row and pushes it to the
 * other players. The match row is read `FOR SHARE`, so a message can never
 * commit after a command that ended the match.
 */
@Injectable()
export class MatchChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gameRegistry: GameRegistry,
    private readonly blocks: BlocksService,
    private readonly emitter: RealtimeEmitterService,
  ) {}

  async send(
    senderId: string,
    matchId: string,
    messageId: string,
    clientMessageId: string,
  ): Promise<QuickChatMessageDto> {
    const entry = lookupQuickChat(messageId);
    if (!entry) {
      throw new BadRequestException('Unknown quick-chat message');
    }

    let result: {
      row: MatchChatMessage;
      fresh: boolean;
      entitled: Set<string>;
    };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        // A bounded wait (items 46 and 47): a lock held too long ends in a 429.
        await boundLockWaits(tx);
        // One sender in one match at a time, so the count below and the
        // insert are atomic. Other senders and other matches never wait.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAT_SENDER_LOCK_NAMESPACE}::int, hashtext(${`${matchId}:${senderId}`}))`;

        // Everything that can turn a send away is decided first, without the
        // match row lock (review L1 of PR #42): a retry or a rate-limited send
        // never contends with the commands and timeouts that lock that row.
        const before = await this.readMatch(tx, matchId);
        // One answer for "no such match" and "not yours".
        if (!before || !before.players.some((p) => p.userId === senderId)) {
          throw new NotFoundException('Match not found');
        }

        // A retry of a send that already succeeded returns the stored message
        // and delivers nothing again.
        const existing = await tx.matchChatMessage.findUnique({
          where: {
            matchId_senderId_clientMessageId: {
              matchId,
              senderId,
              clientMessageId,
            },
          },
        });
        if (existing) {
          if (existing.messageKey !== entry.id) {
            throw new ConflictException(
              'This clientMessageId was already used for a different message',
            );
          }
          return { row: existing, fresh: false, entitled: new Set<string>() };
        }

        this.assertMayChat(before, senderId);

        // The counts are exact: the sender lock keeps every other send by
        // this sender in this match out until this one commits.
        const now = Date.now();
        const recent = await tx.matchChatMessage.count({
          where: {
            matchId,
            senderId,
            createdAt: { gte: new Date(now - QUICK_CHAT_BURST_WINDOW_MS) },
          },
        });
        if (recent >= QUICK_CHAT_BURST_LIMIT) {
          throw new HttpException(
            'You are sending messages too quickly. Please wait a moment.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        const total = await tx.matchChatMessage.count({
          where: { matchId, senderId },
        });
        if (total >= QUICK_CHAT_MATCH_LIMIT) {
          throw new HttpException(
            'You have sent the most messages allowed in this match.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        // Only a send that will be stored takes the match row. It shares the
        // row with readers but conflicts with the FOR UPDATE that every
        // command and timeout takes, so the status re-read here stays true
        // until this transaction commits: a message can never commit after a
        // command that ended the match.
        await tx.$executeRaw`SELECT 1 FROM matches WHERE id = ${matchId} FOR SHARE`;
        const match = await this.readMatch(tx, matchId);
        if (!match) {
          throw new NotFoundException('Match not found');
        }
        const entitled = this.assertMayChat(match, senderId);

        const row = await tx.matchChatMessage.create({
          data: {
            matchId,
            senderId,
            messageKey: entry.id,
            clientMessageId,
          },
        });
        return { row, fresh: true, entitled };
      }, MATCH_TRANSACTION_OPTIONS);
    } catch (error) {
      if (isLockTimeoutError(error)) {
        rethrowAsBusyIfLockTimeout(error);
      }
      // Unreachable while the sender lock is held, but if two identical
      // sends ever got past it, the unique index still stores one row.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const stored = await this.prisma.matchChatMessage.findUnique({
          where: {
            matchId_senderId_clientMessageId: {
              matchId,
              senderId,
              clientMessageId,
            },
          },
        });
        if (stored && stored.messageKey === entry.id) {
          return toQuickChatMessage(stored, entry);
        }
        throw new ConflictException(
          'This clientMessageId was already used for a different message',
        );
      }
      throw error;
    }

    const message = toQuickChatMessage(result.row, entry);
    if (result.fresh) {
      await this.deliver(message, result.entitled).catch(() => {
        // Delivery is best-effort: the message is stored, and every
        // recipient catches up from GET /matches/:id/chat on reconnect.
      });
    }
    return message;
  }

  /** Catalog plus recent messages, for opening the chat or reconnecting. */
  async view(viewerId: string, matchId: string): Promise<QuickChatViewDto> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        gameId: true,
        status: true,
        state: true,
        players: { select: { userId: true, leftAt: true } },
      },
    });
    if (!match || !match.players.some((p) => p.userId === viewerId)) {
      throw new NotFoundException('Match not found');
    }

    const catalog = QUICK_CHAT_MESSAGES.map((m) => ({ ...m }));
    const canChat =
      match.status === 'ACTIVE' && this.entitledPlayers(match).has(viewerId);
    if (!canChat) {
      return { matchId, canChat, catalog, messages: [] };
    }

    const rows = await this.prisma.matchChatMessage.findMany({
      where: { matchId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: QUICK_CHAT_HISTORY_LIMIT,
      include: { sender: { select: { status: true } } },
    });
    const otherSenders = [
      ...new Set(rows.map((r) => r.senderId).filter((id) => id !== viewerId)),
    ];
    const relations = await this.blocks.relationsBetween(
      viewerId,
      otherSenders,
    );

    const messages: QuickChatMessageDto[] = [];
    for (const row of rows.reverse()) {
      const entry = lookupQuickChat(row.messageKey);
      if (!entry) continue;
      if (row.senderId !== viewerId) {
        const relation = relations.get(row.senderId);
        if (relation?.blockedByViewer || relation?.blockedViewer) continue;
        if (row.sender.status !== 'ACTIVE') continue;
      }
      messages.push(toQuickChatMessage(row, entry));
    }
    return { matchId, canChat, catalog, messages };
  }

  /**
   * Pushes a stored message to the sender (their other devices) and to every
   * other player who may chat in the match, has an active account, and has no
   * block either way with the sender. Each goes to the player's own
   * `user:{id}` room, never to the shared match room, so a blocked or
   * suspended player's open socket - or a socket of someone outside the
   * match - is never sent it.
   */
  private async deliver(
    message: QuickChatMessageDto,
    entitled: Set<string>,
  ): Promise<void> {
    const others = [...entitled].filter((id) => id !== message.senderId);
    const recipients: string[] = [];
    if (others.length > 0) {
      const [active, relations] = await Promise.all([
        this.prisma.user.findMany({
          where: { id: { in: others }, status: 'ACTIVE' },
          select: { id: true },
        }),
        this.blocks.relationsBetween(message.senderId, others),
      ]);
      for (const { id } of active) {
        const relation = relations.get(id);
        if (relation?.blockedByViewer || relation?.blockedViewer) continue;
        recipients.push(id);
      }
    }
    for (const userId of [message.senderId, ...recipients]) {
      this.emitter.emitToUser(userId, QUICK_CHAT_EVENT, message);
    }
  }

  /** The match as the send checks need it, read in the send's transaction. */
  private readMatch(
    tx: Prisma.TransactionClient,
    matchId: string,
  ): Promise<MatchForChat | null> {
    return tx.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        gameId: true,
        status: true,
        state: true,
        players: { select: { userId: true, leftAt: true } },
      },
    });
  }

  /**
   * Refuses a send unless the match is in progress and [senderId] is still
   * taking part; returns everyone who may receive the message.
   */
  private assertMayChat(match: MatchForChat, senderId: string): Set<string> {
    if (match.status !== 'ACTIVE') {
      throw new ConflictException(
        'Chat is only available while the match is in progress',
      );
    }
    const entitled = this.entitledPlayers(match);
    if (!entitled.has(senderId)) {
      throw new ForbiddenException('You are no longer playing in this match');
    }
    return entitled;
  }

  /**
   * The players who may chat in `match` right now: still in it, and - in a
   * game with elimination (ADR-030, e.g. Ludo) - not eliminated. Eliminated
   * players keep exactly the rights they had before this phase (they may
   * still view the match), but chat is part of taking part, so they neither
   * send nor receive it.
   */
  private entitledPlayers(match: MatchForChat): Set<string> {
    const present = match.players
      .filter((p) => p.leftAt === null)
      .map((p) => p.userId);
    const module = this.gameRegistry.get(match.gameId);
    if (!supportsElimination(module)) return new Set(present);
    const active = new Set(
      module.activePlayerIds(module.deserializeState(match.state)),
    );
    return new Set(present.filter((id) => active.has(id)));
  }
}
