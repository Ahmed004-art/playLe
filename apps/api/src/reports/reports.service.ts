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
import type { CreateReportDto } from './dto/report.dto.js';

/** At most this many reports by one player in a rolling 24 hours. */
export const MAX_REPORTS_PER_DAY = 20;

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

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await this.prisma.playerReport.count({
      where: { reporterId: reporter.id, createdAt: { gte: since } },
    });
    if (recent >= MAX_REPORTS_PER_DAY) {
      throw new HttpException(
        'You have sent a lot of reports today. Please try again tomorrow.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      return await this.prisma.playerReport.create({
        data: {
          reporterId: reporter.id,
          reportedUserId: target.id,
          matchId: dto.matchId ?? null,
          contextKey,
          reason: dto.reason,
          description: dto.description ?? null,
        },
      });
    } catch (error) {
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
      throw error;
    }
  }
}
