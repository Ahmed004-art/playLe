import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { StakeRequestDto } from '../../match-stakes/dto/stake-request.dto.js';

export class MatchmakingGameDto {
  @ApiProperty({ example: 'tic_tac_toe' })
  @IsString()
  gameId!: string;

  @ApiProperty({
    required: false,
    type: StakeRequestDto,
    description:
      'Omit for ordinary free play. When given, only matches with a ' +
      'player queued for the identical stake amount/currency.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => StakeRequestDto)
  stake?: StakeRequestDto;

  @ApiProperty({
    required: false,
    minimum: 2,
    maximum: 4,
    description:
      'How many players the match should have, for a game that supports ' +
      'more than one count (ADR-030). Defaults to the game minimum. ' +
      'Only players who asked for the same count are matched together.',
  })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(4)
  playerCount?: number;
}

export class MatchmakingJoinResponseDto {
  @ApiProperty({ enum: ['QUEUED', 'MATCHED'] })
  status!: 'QUEUED' | 'MATCHED';

  @ApiProperty({ required: false, nullable: true, type: String })
  matchId?: string;
}
