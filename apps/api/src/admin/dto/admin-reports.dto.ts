import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsUUID } from 'class-validator';
import {
  MatchStatus,
  PlayerReportReason,
  PlayerReportStatus,
  UserStatus,
} from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { ModerationReasonDto } from './admin-moderation.dto.js';

/** The statuses an admin decision can move an OPEN report to. */
export const REPORT_DECISIONS = ['REVIEWED', 'DISMISSED', 'ACTIONED'] as const;
export type ReportDecision = (typeof REPORT_DECISIONS)[number];

/** `GET /admin/reports` (Phase 14.5 - ADR-035). */
export class AdminReportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PlayerReportStatus })
  @IsOptional()
  @IsEnum(PlayerReportStatus)
  status?: PlayerReportStatus;

  @ApiPropertyOptional({ enum: PlayerReportReason })
  @IsOptional()
  @IsEnum(PlayerReportReason)
  reason?: PlayerReportReason;

  @ApiPropertyOptional({ description: 'Reports about this player.' })
  @IsOptional()
  @IsUUID()
  reportedUserId?: string;

  @ApiPropertyOptional({ description: 'Reports made by this player.' })
  @IsOptional()
  @IsUUID()
  reporterId?: string;
}

/**
 * `POST /admin/reports/:id/decision`: the outcome plus the same mandatory
 * reason as every other moderation action (10-500 characters, trimmed).
 */
export class ReportDecisionDto extends ModerationReasonDto {
  @ApiProperty({ enum: REPORT_DECISIONS })
  @IsIn(REPORT_DECISIONS)
  decision!: ReportDecision;
}

export class AdminReportPartyDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ enum: UserStatus }) status!: UserStatus;
}

export class AdminReportMatchDto {
  @ApiProperty() id!: string;
  @ApiProperty() gameId!: string;
  @ApiProperty({ enum: MatchStatus }) status!: MatchStatus;
  @ApiProperty() createdAt!: Date;
}

export class AdminReportDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PlayerReportReason }) reason!: PlayerReportReason;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ enum: PlayerReportStatus }) status!: PlayerReportStatus;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: AdminReportPartyDto }) reporter!: AdminReportPartyDto;
  @ApiProperty({ type: AdminReportPartyDto })
  reportedUser!: AdminReportPartyDto;
  @ApiProperty({
    nullable: true,
    type: AdminReportMatchDto,
    description: 'The match the report is about, if any.',
  })
  match!: AdminReportMatchDto | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The match id the report named, even if that match is gone.',
  })
  matchId!: string | null;
  @ApiProperty({ nullable: true, type: String })
  decisionReason!: string | null;
  @ApiProperty({ nullable: true, type: String })
  decidedByAdminId!: string | null;
  @ApiProperty({ nullable: true, type: String })
  decidedByUsername!: string | null;
  @ApiProperty({ nullable: true, type: Date }) decidedAt!: Date | null;
}

export class AdminReportDetailDto extends AdminReportDto {
  @ApiProperty({
    description:
      'All reports about the same player: how many are open, and in total.',
  })
  reportsAgainstPlayer!: { open: number; total: number };
}
