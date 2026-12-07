import { ApiProperty } from '@nestjs/swagger';
import { PlayerRelationshipDto } from './player-relationship.dto.js';

/**
 * Everything a player's public profile may contain. Deliberately an explicit
 * allow-list: nothing is copied from the `User` row wholesale, so a column
 * added to `User` later can never leak through here.
 */
export class PlayerProfileResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'As stored; clients fall back to the username when null.',
  })
  displayName!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'A preset avatar key (ADR-031), or null.',
  })
  avatarKey!: string | null;
  @ApiProperty({
    description:
      'COMPLETED matches with a confirmed outcome (wins + losses + draws).',
  })
  gamesPlayed!: number;
  @ApiProperty() wins!: number;
  @ApiProperty() losses!: number;
  @ApiProperty() draws!: number;

  @ApiProperty({
    type: PlayerRelationshipDto,
    description: "The viewer's own relationship to this player (ADR-037).",
  })
  relationship!: PlayerRelationshipDto;
}
