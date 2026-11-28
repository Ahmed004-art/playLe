import type { Match, MatchTerminationReason, Prisma } from '@prisma/client';
import type { GameModule } from '../games/contracts/game-module.interface.js';

/**
 * Multi-player elimination (ADR-030), shared by the three ways a player can
 * leave a match early: resignation (`MatchesService`), turn timeout and a
 * disconnect past the grace period (`MatchTimeoutService`). Every caller holds
 * the match row lock (`SELECT ... FOR UPDATE`) and has already checked the
 * match is `ACTIVE`.
 *
 * Only for games implementing both elimination hooks; any other game keeps
 * its existing two-player path, unchanged.
 */
export function supportsElimination(
  module: GameModule,
): module is GameModule &
  Required<Pick<GameModule, 'activePlayerIds' | 'eliminatePlayer'>> {
  return (
    typeof module.activePlayerIds === 'function' &&
    typeof module.eliminatePlayer === 'function'
  );
}

export type EliminationOutcome =
  /** The player was not active (already eliminated): nothing changed. */
  | { kind: 'not-active' }
  /** The player was eliminated and play continues. */
  | { kind: 'continued'; match: Match }
  /** The elimination left one player, who has won. */
  | { kind: 'finished'; match: Match };

export async function eliminatePlayerLocked(params: {
  tx: Prisma.TransactionClient;
  match: Match;
  module: GameModule &
    Required<Pick<GameModule, 'activePlayerIds' | 'eliminatePlayer'>>;
  userId: string;
  /** Recorded only if the elimination ends the match. */
  terminationReason: MatchTerminationReason;
  /** The status the match takes if the elimination ends it. */
  finishedStatus: 'COMPLETED' | 'ABANDONED';
  turnTimeoutSeconds: number | null;
}): Promise<EliminationOutcome> {
  const {
    tx,
    match,
    module,
    userId,
    terminationReason,
    finishedStatus,
    turnTimeoutSeconds,
  } = params;
  const state = module.deserializeState(match.state);
  if (!module.activePlayerIds(state).includes(userId)) {
    return { kind: 'not-active' };
  }

  const next = module.eliminatePlayer(state, userId);
  const result = module.getResult(next);
  const serialized = module.serializeState(next) as Prisma.InputJsonValue;
  const stateVersion = match.stateVersion + 1;

  if (result) {
    const updated = await tx.match.update({
      where: { id: match.id },
      data: {
        state: serialized,
        stateVersion,
        status: finishedStatus,
        completedAt: new Date(),
        winnerUserId: result.winnerUserId,
        resultIsDraw: result.isDraw,
        terminationReason,
        turnDeadlineAt: null,
        pendingDrawOfferByUserId: null,
        pendingDrawOfferExpiresAt: null,
      },
    });
    return { kind: 'finished', match: updated };
  }

  // A new player on turn gets a fresh clock; otherwise the clock runs on.
  const turnChanged =
    module.currentTurnUserId(state) !== module.currentTurnUserId(next);
  const turnDeadlineAt =
    turnChanged && turnTimeoutSeconds
      ? new Date(Date.now() + turnTimeoutSeconds * 1000)
      : match.turnDeadlineAt;
  const updated = await tx.match.update({
    where: { id: match.id },
    data: { state: serialized, stateVersion, turnDeadlineAt },
  });
  return { kind: 'continued', match: updated };
}
