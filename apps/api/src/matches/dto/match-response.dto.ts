import { ApiProperty } from '@nestjs/swagger';
import { MatchStatus, MatchTerminationReason } from '@prisma/client';
import type { Match, MatchPlayer } from '@prisma/client';

export class MatchPlayerResponseDto {
  @ApiProperty() userId!: string;
  @ApiProperty() seat!: number;
  @ApiProperty() connected!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Phase 14.1 (ADR-031). Null when this player is hidden from the viewer ' +
      'by a block in either direction, or the account is no longer active - ' +
      'the same rule as GET /users/summaries.',
  })
  username!: string | null;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ nullable: true, type: String }) avatarKey!: string | null;
}

/** How a player is labelled for one viewer (see `ProfilesService.getSummaries`). */
export interface PlayerIdentity {
  username: string;
  displayName: string | null;
  avatarKey: string | null;
}

export class MatchResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() gameId!: string;
  @ApiProperty() gameVersion!: number;
  @ApiProperty({ enum: MatchStatus }) status!: MatchStatus;
  @ApiProperty() stateVersion!: number;
  @ApiProperty({ description: 'Game-module-defined, opaque to the platform.' })
  state!: unknown;
  @ApiProperty({ nullable: true, type: String }) winnerUserId!: string | null;
  @ApiProperty() resultIsDraw!: boolean;
  @ApiProperty({ enum: MatchTerminationReason, nullable: true })
  terminationReason!: MatchTerminationReason | null;
  @ApiProperty({
    nullable: true,
    type: Date,
    description:
      'The deadline for whoever currently holds the turn to move (Phase ' +
      '9). Display-only for the client — the server is the sole arbiter ' +
      'of expiry (see ADR-024).',
  })
  turnDeadlineAt!: Date | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The userId of whoever currently has a pending draw offer open, if any.',
  })
  pendingDrawOfferByUserId!: string | null;
  @ApiProperty({
    description: 'Whether this game accepts a RESIGN command (Phase 9).',
  })
  supportsResignation!: boolean;
  @ApiProperty({
    description:
      'Whether this game accepts DRAW_OFFER/DRAW_ACCEPT/DRAW_REJECT (Phase 9).',
  })
  supportsDraws!: boolean;
  @ApiProperty({ type: [MatchPlayerResponseDto] })
  players!: MatchPlayerResponseDto[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) startedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) completedAt!: Date | null;
}

export function toMatchResponse(
  match: Match & { players: MatchPlayer[] },
  capabilities: { supportsResignation: boolean; supportsDraws: boolean },
  /** The state as this viewer may see it (`GameRegistry.viewState`). */
  state: unknown = match.state,
  /** Players this viewer may see named; anyone missing is unnamed. */
  identities: ReadonlyMap<string, PlayerIdentity> = new Map(),
): MatchResponseDto {
  return {
    id: match.id,
    gameId: match.gameId,
    gameVersion: match.gameVersion,
    status: match.status,
    stateVersion: match.stateVersion,
    state,
    winnerUserId: match.winnerUserId,
    resultIsDraw: match.resultIsDraw,
    terminationReason: match.terminationReason,
    turnDeadlineAt: match.turnDeadlineAt,
    pendingDrawOfferByUserId: match.pendingDrawOfferByUserId,
    supportsResignation: capabilities.supportsResignation,
    supportsDraws: capabilities.supportsDraws,
    players: match.players.map((p) => {
      const identity = identities.get(p.userId);
      return {
        userId: p.userId,
        seat: p.seat,
        connected: p.disconnectedAt === null,
        username: identity?.username ?? null,
        displayName: identity?.displayName ?? null,
        avatarKey: identity?.avatarKey ?? null,
      };
    }),
    createdAt: match.createdAt,
    startedAt: match.startedAt,
    completedAt: match.completedAt,
  };
}
