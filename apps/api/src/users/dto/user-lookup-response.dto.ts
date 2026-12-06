import { ApiProperty } from '@nestjs/swagger';
import { PlayerRelationshipDto } from './player-relationship.dto.js';

/**
 * Deliberately minimal — just enough to resolve a known, exact username to
 * a user id (direct challenges, Find a player). Not a directory or search
 * feature (see CLAUDE.md "what not to build yet"). Returns id, username and
 * the viewer's own relationship to that player (Phase 14.7 - ADR-037), and
 * nothing else.
 */
export class UserLookupResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;

  @ApiProperty({
    type: PlayerRelationshipDto,
    description: "The viewer's own relationship to this player (ADR-037).",
  })
  relationship!: PlayerRelationshipDto;
}
