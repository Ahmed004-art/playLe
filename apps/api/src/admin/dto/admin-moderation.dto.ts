import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AdminAuditAction, UserRole, UserStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Every moderation action needs a recorded reason (Phase 14.2 - ADR-032),
 * the same rule as admin withdrawal actions: at least 10 characters after
 * trimming, at most 500.
 */
export class ModerationReasonDto {
  @ApiProperty({
    example: 'Repeated abusive behaviour reported via support ticket #512',
    minLength: 10,
    maxLength: 500,
  })
  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'reason must be at least 10 characters' })
  @MaxLength(500, { message: 'reason must be at most 500 characters' })
  reason!: string;
}

/** `GET /admin/users`. */
export class AdminUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Part of a username, display name, email or phone number (case ' +
      'insensitive), or an exact user id. 2-100 characters.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;
}

/** `GET /admin/audit-logs`. */
export class AdminAuditLogQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AdminAuditAction })
  @IsOptional()
  @IsEnum(AdminAuditAction)
  action?: AdminAuditAction;

  @ApiPropertyOptional({ description: 'The acting admin.' })
  @IsOptional()
  @IsUUID()
  adminId?: string;

  @ApiPropertyOptional({ enum: ['USER', 'GAME', 'REPORT'] })
  @IsOptional()
  @IsIn(['USER', 'GAME', 'REPORT'])
  targetType?: 'USER' | 'GAME' | 'REPORT';

  @ApiPropertyOptional({ description: 'A user id, game id or report id.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  targetId?: string;

  @ApiPropertyOptional({ type: Date, description: 'From (inclusive).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ type: Date, description: 'To (exclusive).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class AdminUserSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty({ nullable: true, type: String }) phoneNumber!: string | null;
  @ApiProperty({ enum: UserRole }) role!: UserRole;
  @ApiProperty({ enum: UserStatus }) status!: UserStatus;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) lastLoginAt!: Date | null;
}

export class AdminAuditLogEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: AdminAuditAction }) action!: AdminAuditAction;
  @ApiProperty({ nullable: true, type: String }) adminId!: string | null;
  @ApiProperty({ nullable: true, type: String })
  adminUsername!: string | null;
  @ApiProperty({ nullable: true, type: String }) targetType!: string | null;
  @ApiProperty({ nullable: true, type: String }) targetId!: string | null;
  @ApiProperty({ nullable: true, type: String }) detail!: string | null;
  @ApiProperty({ nullable: true, type: String }) ipAddress!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class AdminUserDetailDto extends AdminUserSummaryDto {
  @ApiProperty({ nullable: true, type: String }) avatarKey!: string | null;
  @ApiProperty({ nullable: true, type: Date }) emailVerifiedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) phoneVerifiedAt!: Date | null;

  @ApiProperty({
    description:
      'Read-only balances (minor units as strings). Suspension never changes them.',
    nullable: true,
  })
  wallet!: {
    currency: string;
    availableBalanceMinor: string;
    heldBalanceMinor: string;
  } | null;

  @ApiProperty() matchesPlayed!: number;

  @ApiProperty({
    description:
      'WAITING / READY / ACTIVE matches. Suspension does not end them: see ADR-032.',
  })
  openMatches!: { id: string; gameId: string; status: string }[];

  @ApiProperty({
    description:
      'Whether this account may be suspended by the caller, and if not, why.',
  })
  canSuspend!: boolean;
  @ApiProperty({ nullable: true, type: String })
  protectedReason!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The suspension in force, from the audit log.',
  })
  suspension!: {
    at: Date;
    byAdminId: string | null;
    reason: string | null;
  } | null;

  @ApiProperty({ type: [AdminAuditLogEntryDto] })
  moderationHistory!: AdminAuditLogEntryDto[];
}

export class AdminGameDto {
  @ApiProperty() id!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty() enabled!: boolean;
  @ApiProperty() minPlayers!: number;
  @ApiProperty() maxPlayers!: number;
  @ApiProperty({
    description:
      'Whether this server has the game implemented; only such games can be enabled.',
  })
  implemented!: boolean;
  @ApiProperty({
    description: 'WAITING / READY / ACTIVE matches of this game.',
  })
  openMatches!: number;
}
