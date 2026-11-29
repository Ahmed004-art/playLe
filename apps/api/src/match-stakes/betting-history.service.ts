import { BadRequestException, Injectable } from '@nestjs/common';
import type { Match, MatchPlayer, MatchStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import {
  describeBetting,
  type BettingFinancials,
  type BettingOutcome,
  type BettingOutcomeFilter,
} from './betting-history.js';

/** A match that has ended, one way or another. */
const FINISHED: MatchStatus[] = [
  'COMPLETED',
  'CANCELLED',
  'ABANDONED',
  'EXPIRED',
];

export interface BettingHistoryQuery {
  cursor?: string;
  limit: number;
  gameId?: string;
  outcome?: BettingOutcomeFilter;
  from?: Date;
  to?: Date;
}

export interface BettingHistoryRecord {
  match: Match & { players: MatchPlayer[] };
  outcome: BettingOutcome;
  financial: BettingFinancials | null;
}

/**
 * Phase 14.4 (ADR-034): the signed-in player's own betting history. Strictly
 * read-only - it reads `Match`, `MatchStake`, `Settlement` and the viewer's
 * own `SettlementEntry` rows and never writes anything or touches a wallet.
 *
 * Lists every finished match the viewer played, plus any staked match still
 * in progress (its money is committed, so it belongs in a betting history),
 * newest first. Scoped by construction: the only user id it ever uses is the
 * caller's own.
 */
@Injectable()
export class BettingHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    userId: string,
    query: BettingHistoryQuery,
  ): Promise<CursorPage<BettingHistoryRecord>> {
    const { cursor, limit, gameId, outcome, from, to } = query;
    if (from && to && from > to) {
      throw new BadRequestException('"from" must not be after "to"');
    }

    const filters: Prisma.MatchWhereInput[] = [
      { players: { some: { userId } } },
      { OR: [{ status: { in: FINISHED } }, { stake: { isNot: null } }] },
    ];
    if (gameId) filters.push({ gameId });
    if (from || to) {
      filters.push({
        createdAt: {
          ...(from ? { gte: from } : {}),
          ...(to ? { lte: to } : {}),
        },
      });
    }
    if (outcome) filters.push(outcomeFilter(userId, outcome));

    const matches = await this.prisma.match.findMany({
      where: { AND: filters },
      include: {
        players: true,
        stake: {
          include: {
            players: true,
            // Only the viewer's own entries: never other players' rows or
            // the platform's fee entry.
            settlement: { include: { entries: { where: { userId } } } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = matches.length > limit;
    const page = hasMore ? matches.slice(0, limit) : matches;
    return {
      items: page.map(({ stake, ...match }) => ({
        match,
        ...describeBetting(userId, stake),
      })),
      nextCursor: hasMore ? page[page.length - 1].id : null,
    };
  }
}

/**
 * The database form of `describeBetting`: a match passes the filter exactly
 * when `describeBetting` would give it that outcome for this viewer.
 */
function outcomeFilter(
  userId: string,
  outcome: BettingOutcomeFilter,
): Prisma.MatchWhereInput {
  const settledWith = (
    where: Prisma.SettlementWhereInput,
  ): Prisma.MatchWhereInput => ({
    stake: {
      is: {
        players: { some: { userId } },
        settlement: { is: { status: 'COMPLETED', ...where } },
      },
    },
  });
  const refunds: Prisma.SettlementWhereInput = {
    outcome: { in: ['CANCELLED', 'REFUND'] },
  };

  switch (outcome) {
    case 'FREE':
      return { stake: { is: null } };
    case 'PENDING':
      return {
        stake: {
          is: {
            players: { some: { userId } },
            OR: [
              { settlement: { is: null } },
              { settlement: { is: { status: { not: 'COMPLETED' } } } },
            ],
          },
        },
      };
    case 'WIN':
      return settledWith({
        outcome: 'WIN',
        entries: { some: { userId, role: 'WINNER' } },
      });
    case 'LOSS':
      return settledWith({
        outcome: 'WIN',
        entries: { some: { userId, role: 'LOSER' } },
      });
    case 'DRAW':
      return settledWith({
        outcome: 'DRAW',
        entries: { some: { userId, role: 'DRAW_PARTICIPANT' } },
      });
    case 'REFUND':
      return settledWith({
        ...refunds,
        entries: { some: { userId, role: 'REFUND_RECIPIENT' } },
      });
    case 'CANCELLED':
      return {
        AND: [
          settledWith({ ...refunds, entries: { none: { userId } } }),
          { stake: { is: { players: { some: { userId, heldAt: null } } } } },
        ],
      };
  }
}
