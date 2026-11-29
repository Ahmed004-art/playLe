import { ApiProperty } from '@nestjs/swagger';
import { InboxNotificationKind } from '@prisma/client';

export class InboxActorDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ nullable: true, type: String }) avatarKey!: string | null;
}

/** One notification as its recipient sees it (Phase 14.3 - ADR-033). */
export class InboxNotificationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: InboxNotificationKind }) kind!: InboxNotificationKind;
  @ApiProperty() read!: boolean;
  @ApiProperty() createdAt!: Date;

  @ApiProperty({
    type: InboxActorDto,
    nullable: true,
    description:
      'The other player, when one is involved and visible to you (the same ' +
      'rules as GET /users/summaries); otherwise null.',
  })
  actor!: InboxActorDto | null;

  @ApiProperty({ nullable: true, type: String }) matchId!: string | null;
  @ApiProperty({ nullable: true, type: String }) challengeId!: string | null;
  @ApiProperty({ nullable: true, type: String }) gameId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'MATCH_RESULT only: WON, LOST, DRAW or NO_RESULT.',
  })
  outcome!: string | null;
  @ApiProperty({ nullable: true, type: String })
  terminationReason!: string | null;
}

export class InboxPageDto {
  @ApiProperty({ type: [InboxNotificationDto] })
  items!: InboxNotificationDto[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export class UnreadCountDto {
  @ApiProperty() count!: number;
}

export class MarkAllReadDto {
  @ApiProperty() updated!: number;
}
