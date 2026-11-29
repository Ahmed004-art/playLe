import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  MatchStakeStatus,
  MatchStatus,
  MatchTerminationReason,
  SettlementOutcome,
  SettlementStatus,
} from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import {
  BETTING_OUTCOME_FILTERS,
  BETTING_OUTCOMES,
  type BettingOutcome,
  type BettingOutcomeFilter,
} from '../betting-history.js';
import type { BettingHistoryRecord } from '../betting-history.service.js';
import type { PlayerIdentity } from '../../matches/dto/match-response.dto.js';

export class BettingHistoryQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Only matches of this game.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9_]+$/)
  gameId?: string;

  @ApiPropertyOptional({ enum: BETTING_OUTCOME_FILTERS })
  @IsOptional()
  @IsIn(BETTING_OUTCOME_FILTERS)
  outcome?: BettingOutcomeFilter;

  @ApiPropertyOptional({
    type: Date,
    description: 'Only matches created at or after this instant (ISO 8601).',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({
    type: Date,
    description: 'Only matches created at or before this instant (ISO 8601).',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class BettingHistoryPlayerDto {
  @ApiProperty() userId!: string;
  @ApiProperty() seat!: number;
  @ApiProperty({ nullable: true, type: String }) username!: string | null;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ nullable: true, type: String }) avatarKey!: string | null;
}

export class BettingFinancialsDto {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'The agreed per-player stake, minor units.' })
  stakeAmountMinor!: string;
  @ApiProperty({ enum: MatchStakeStatus }) stakeStatus!: MatchStakeStatus;
  @ApiProperty({ description: "Whether the viewer's own stake was taken." })
  stakeHeld!: boolean;
  @ApiProperty({ enum: SettlementStatus, nullable: true })
  settlementStatus!: SettlementStatus | null;
  @ApiProperty({ enum: SettlementOutcome, nullable: true })
  settlementOutcome!: SettlementOutcome | null;
  @ApiProperty({ nullable: true, type: String })
  poolAmountMinor!: string | null;
  @ApiProperty({ nullable: true, type: String })
  platformFeeAmountMinor!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Credited to the viewer's available balance by settlement.",
  })
  payoutAmountMinor!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The viewer's net gain (+) or loss (-) from the match.",
  })
  netAmountMinor!: string | null;
  @ApiProperty({ nullable: true, type: Date }) settledAt!: Date | null;
}

export class BettingHistoryItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() gameId!: string;
  @ApiProperty({ enum: MatchStatus }) status!: MatchStatus;
  @ApiProperty({ nullable: true, type: String }) winnerUserId!: string | null;
  @ApiProperty() resultIsDraw!: boolean;
  @ApiProperty({ enum: MatchTerminationReason, nullable: true })
  terminationReason!: MatchTerminationReason | null;
  @ApiProperty({ type: [BettingHistoryPlayerDto] })
  players!: BettingHistoryPlayerDto[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) completedAt!: Date | null;
  @ApiProperty({
    enum: BETTING_OUTCOMES,
    description:
      "The viewer's financial outcome, from the settlement records only.",
  })
  outcome!: BettingOutcome;
  @ApiProperty({
    nullable: true,
    type: BettingFinancialsDto,
    description: 'Null for a free (non-staked) match.',
  })
  financial!: BettingFinancialsDto | null;
}

export class BettingHistoryPageDto {
  @ApiProperty({ type: [BettingHistoryItemDto] })
  items!: BettingHistoryItemDto[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export function toBettingHistoryItem(
  record: BettingHistoryRecord,
  identities: ReadonlyMap<string, PlayerIdentity>,
): BettingHistoryItemDto {
  const { match } = record;
  return {
    id: match.id,
    gameId: match.gameId,
    status: match.status,
    winnerUserId: match.winnerUserId,
    resultIsDraw: match.resultIsDraw,
    terminationReason: match.terminationReason,
    players: match.players.map((p) => {
      const identity = identities.get(p.userId);
      return {
        userId: p.userId,
        seat: p.seat,
        username: identity?.username ?? null,
        displayName: identity?.displayName ?? null,
        avatarKey: identity?.avatarKey ?? null,
      };
    }),
    createdAt: match.createdAt,
    completedAt: match.completedAt,
    outcome: record.outcome,
    financial: record.financial,
  };
}
