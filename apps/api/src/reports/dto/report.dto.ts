import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  ValidateBy,
  buildMessage,
  type ValidationOptions,
} from 'class-validator';
import { PlayerReportReason, PlayerReportStatus } from '@prisma/client';
import type { PlayerReport } from '@prisma/client';
import {
  cleanReportDescription,
  codePointLength,
  MAX_REPORT_DESCRIPTION,
} from '../report-text.js';

/**
 * At most [max] Unicode code points - the unit of the database's
 * `char_length()` CHECK (review M1). class-validator's `MaxLength` counts a
 * character plus a variation selector as one, so text it accepts could still
 * break the CHECK and fail with a 500; this cannot.
 */
function MaxCodePoints(
  max: number,
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'maxCodePoints',
      constraints: [max],
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && codePointLength(value) <= max,
        defaultMessage: buildMessage(
          (each) => `${each}$property must be at most $constraint1 characters`,
          options,
        ),
      },
    },
    options,
  );
}

/** `POST /v1/reports` (Phase 14.5 - ADR-035). */
export class CreateReportDto {
  @ApiProperty({ description: 'The player being reported.' })
  @IsUUID()
  reportedUserId!: string;

  @ApiProperty({ enum: PlayerReportReason })
  @IsEnum(PlayerReportReason)
  reason!: PlayerReportReason;

  @ApiPropertyOptional({
    description:
      `Optional, up to ${MAX_REPORT_DESCRIPTION} characters (Unicode code ` +
      'points, as PostgreSQL counts them) after cleaning (control ' +
      'characters removed, whitespace tidied).',
    maxLength: MAX_REPORT_DESCRIPTION,
  })
  @IsOptional()
  @Transform(({ value }) => cleanReportDescription(value))
  @IsString()
  @MaxCodePoints(MAX_REPORT_DESCRIPTION)
  description?: string | null;

  @ApiPropertyOptional({
    description:
      'For a report about a match: both you and the reported player must ' +
      'have played in it.',
  })
  @IsOptional()
  @IsUUID()
  matchId?: string;
}

/**
 * What the reporter gets back: their own report, minus anything an admin
 * later adds. There is no endpoint for reading reports as a player.
 */
export class ReportReceiptDto {
  @ApiProperty() id!: string;
  @ApiProperty() reportedUserId!: string;
  @ApiProperty({ nullable: true, type: String }) matchId!: string | null;
  @ApiProperty({ enum: PlayerReportReason }) reason!: PlayerReportReason;
  @ApiProperty({ enum: PlayerReportStatus }) status!: PlayerReportStatus;
  @ApiProperty() createdAt!: Date;
}

export function toReportReceipt(report: PlayerReport): ReportReceiptDto {
  return {
    id: report.id,
    reportedUserId: report.reportedUserId,
    matchId: report.matchId,
    reason: report.reason,
    status: report.status,
    createdAt: report.createdAt,
  };
}
