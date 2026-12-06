import { ApiProperty } from '@nestjs/swagger';

/**
 * The authenticated viewer's relationship to a player they can see (Phase
 * 14.7 - ADR-037). Every state describes the viewer's own side only:
 * there is deliberately no state for "this player blocked you" - such a
 * player is a 404 on every endpoint that returns this object.
 */
export const PLAYER_RELATIONSHIP_STATES = [
  'SELF',
  'BLOCKED_BY_YOU',
  'FRIEND',
  'REQUEST_RECEIVED',
  'REQUEST_SENT',
  'NONE',
] as const;

export type PlayerRelationshipState =
  (typeof PLAYER_RELATIONSHIP_STATES)[number];

export class PlayerRelationshipDto {
  @ApiProperty({
    enum: PLAYER_RELATIONSHIP_STATES,
    description:
      'SELF: your own account. BLOCKED_BY_YOU: you have blocked this ' +
      'player. FRIEND: you are friends. REQUEST_RECEIVED: this player sent ' +
      'you a pending friend request. REQUEST_SENT: you sent this player a ' +
      'pending friend request. NONE: none of these.',
  })
  state!: PlayerRelationshipState;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The pending friend request id for REQUEST_RECEIVED (to accept or ' +
      'decline) and REQUEST_SENT (to cancel); null for every other state.',
  })
  requestId!: string | null;
}
