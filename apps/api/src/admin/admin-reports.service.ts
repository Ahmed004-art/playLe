import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AdminAuditAction, Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminAuditService } from '../audit/admin-audit.service.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import type { RequestOrigin } from './admin-moderation.service.js';
import type {
  AdminReportDetailDto,
  AdminReportDto,
  AdminReportsQueryDto,
  ReportDecision,
} from './dto/admin-reports.dto.js';

const AUDIT_ACTION: Record<ReportDecision, AdminAuditAction> = {
  REVIEWED: 'REPORT_REVIEWED',
  DISMISSED: 'REPORT_DISMISSED',
  ACTIONED: 'REPORT_ACTIONED',
};

const PARTY = {
  select: { id: true, username: true, displayName: true, status: true },
} as const;

const REPORT_INCLUDE = {
  reporter: PARTY,
  reportedUser: PARTY,
  match: { select: { id: true, gameId: true, status: true, createdAt: true } },
  decidedByAdmin: { select: { username: true } },
} satisfies Prisma.PlayerReportInclude;

type ReportWithParties = Prisma.PlayerReportGetPayload<{
  include: typeof REPORT_INCLUDE;
}>;

/**
 * Phase 14.5 (ADR-035): the admin side of player reports - the queue, one
 * report, and a decision on it.
 *
 * A decision records a status, the admin and their mandatory reason, and an
 * audit entry in the same transaction. It does nothing else: no suspension,
 * block, wallet, ledger, stake, settlement or match change. An admin who
 * decides to act does so separately (e.g. user management's suspension, with
 * its own audit entry) and records the report as ACTIONED.
 */
@Injectable()
export class AdminReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AdminAuditService,
  ) {}

  async list(query: AdminReportsQueryDto): Promise<CursorPage<AdminReportDto>> {
    const where: Prisma.PlayerReportWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.reason && { reason: query.reason }),
      ...(query.reportedUserId && { reportedUserId: query.reportedUserId }),
      ...(query.reporterId && { reporterId: query.reporterId }),
    };
    const reports = await this.prisma.playerReport.findMany({
      where,
      include: REPORT_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = reports.length > query.limit;
    const items = hasMore ? reports.slice(0, query.limit) : reports;
    return {
      items: items.map(toAdminReport),
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async get(id: string): Promise<AdminReportDetailDto> {
    const report = await this.prisma.playerReport.findUnique({
      where: { id },
      include: REPORT_INCLUDE,
    });
    if (!report) throw new NotFoundException('Report not found');
    const [open, total] = await Promise.all([
      this.prisma.playerReport.count({
        where: { reportedUserId: report.reportedUserId, status: 'OPEN' },
      }),
      this.prisma.playerReport.count({
        where: { reportedUserId: report.reportedUserId },
      }),
    ]);
    return { ...toAdminReport(report), reportsAgainstPlayer: { open, total } };
  }

  async decide(
    admin: User,
    id: string,
    decision: ReportDecision,
    reason: string,
    origin: RequestOrigin,
  ): Promise<AdminReportDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      // Conditional: only an OPEN report is decided, and of two concurrent
      // decisions exactly one succeeds (the other sees count 0).
      const { count } = await tx.playerReport.updateMany({
        where: { id, status: 'OPEN' },
        data: {
          status: decision,
          decisionReason: reason,
          decidedByAdminId: admin.id,
          decidedAt: new Date(),
        },
      });
      if (count === 0) {
        const exists = await tx.playerReport.findUnique({
          where: { id },
          select: { status: true },
        });
        if (!exists) throw new NotFoundException('Report not found');
        throw new ConflictException(
          `This report has already been decided (${exists.status})`,
        );
      }
      await this.audit.recordWith(tx, AUDIT_ACTION[decision], {
        adminId: admin.id,
        detail: reason,
        targetType: 'REPORT',
        targetId: id,
        ...origin,
      });
    });
    return this.get(id);
  }
}

function toAdminReport(report: ReportWithParties): AdminReportDto {
  return {
    id: report.id,
    reason: report.reason,
    description: report.description,
    status: report.status,
    createdAt: report.createdAt,
    reporter: report.reporter,
    reportedUser: report.reportedUser,
    match: report.match,
    // The id named in the report, kept even if the match row is gone.
    matchId: report.contextKey.startsWith('match:')
      ? report.contextKey.slice('match:'.length)
      : null,
    decisionReason: report.decisionReason,
    decidedByAdminId: report.decidedByAdminId,
    decidedByUsername: report.decidedByAdmin?.username ?? null,
    decidedAt: report.decidedAt,
  };
}
