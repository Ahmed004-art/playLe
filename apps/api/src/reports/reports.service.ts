import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type PlayerReport, type User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { MATCH_TRANSACTION_OPTIONS } from '../common/prisma-transaction.constants.js';
import type { CreateReportDto } from './dto/report.dto.js';
import { MAX_REPORT_DESCRIPTION } from './report-text.js';
import {
  boundLockWaits,
  isLockTimeoutError,
  rethrowAsBusyIfLockTimeout,
} from '../common/social-lock-timeout.js';

/** At most this many reports by one player in a rolling 24 hours. */
export const MAX_REPORTS_PER_DAY = 20;

/**
 * Namespace for the two-key `pg_advisory_xact_lock` taken per reporter
 * (review M2). Two-key locks are a separate key space from the single-key
 * per-user locks of `MatchesService.createMatchGuarded`, and this namespace
 * differs from the pair lock (1201) and the friend-slot lock (1202), so a
 * report lock never waits on, or holds up, anything else.
 */
const REPORTER_LOCK_NAMESPACE = 1451;

/**
 * Phase 14.5 (ADR-035): players reporting other players.
 *
 * Creating a report only inserts a `PlayerReport` row. It never suspends,
 * blocks or notifies anyone, never touches a wallet, ledger, stake or
 * settlement row, and never changes a match. A reported player is not told,
 * and no player-facing endpoint reads reports at all.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(reporter: User, dto: CreateReportDto): Promise<PlayerReport> {
    if (dto.reportedUserId === reporter.id) {
      throw new BadRequestException('You cannot report yourself');
    }

    // Only players can be reported - not admins or the system account. The
    // same answer for "no such user", so ids cannot be probed for roles.
    const target = await this.prisma.user.findUnique({
      where: { id: dto.reportedUserId },
      select: { id: true, role: true },
    });
    if (!target || target.role !== 'USER') {
      throw new NotFoundException('Player not found');
    }

    let contextKey = 'profile';
    if (dto.matchId) {
      // Both must have played in it. One answer for "no such match" and "not
      // both of you", so a match id reveals nothing to an outsider.
      const players = await this.prisma.matchPlayer.count({
        where: {
          matchId: dto.matchId,
          userId: { in: [reporter.id, target.id] },
        },
      });
      if (players !== 2) throw new NotFoundException('Match not found');
      contextKey = `match:${dto.matchId}`;
    }

    try {
      // The daily limit is a count-then-insert, so it must be atomic (review
      // M2): one transaction per report, holding a lock for this reporter only
      // until it commits. Concurrent submissions by the same reporter queue on
      // the lock and each counts what the previous one committed; different
      // reporters never wait for each other.
      return await this.prisma.$transaction(async (tx) => {
        // A bounded wait (item 43): a lock held too long ends in a 429.
        await boundLockWaits(tx);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${REPORTER_LOCK_NAMESPACE}::int, hashtext(${reporter.id}))`;

        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recent = await tx.playerReport.count({
          where: { reporterId: reporter.id, createdAt: { gte: since } },
        });
        if (recent >= MAX_REPORTS_PER_DAY) {
          throw new HttpException(
            'You have sent a lot of reports today. Please try again tomorrow.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        return tx.playerReport.create({
          data: {
            reporterId: reporter.id,
            reportedUserId: target.id,
            matchId: dto.matchId ?? null,
            contextKey,
            reason: dto.reason,
            description: dto.description ?? null,
          },
        });
      }, MATCH_TRANSACTION_OPTIONS);
    } catch (error) {
      if (isLockTimeoutError(error)) {
        rethrowAsBusyIfLockTimeout(error);
      }
      // The partial unique index `player_reports_open_once`: this reporter
      // already has an OPEN report on this player in this context (also
      // when two identical submissions race).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          dto.matchId
            ? 'You have already reported this player for this match. It is waiting for review.'
            : 'You have already reported this player. It is waiting for review.',
        );
      }
      // Defence in depth for review M1: the description is validated in code
      // points, as the CHECK counts, so this should be unreachable - but if
      // the CHECK ever disagrees, the answer is a validation error, not a 500.
      if (
        error instanceof Error &&
        error.message.includes('player_reports_description_length')
      ) {
        throw new BadRequestException(
          `description must be at most ${MAX_REPORT_DESCRIPTION} characters`,
        );
      }
      throw error;
    }
  }
}
