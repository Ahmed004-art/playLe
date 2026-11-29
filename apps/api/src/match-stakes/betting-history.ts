import type {
  MatchStake,
  MatchStakePlayer,
  MatchStakeStatus,
  Settlement,
  SettlementEntry,
  SettlementOutcome,
  SettlementStatus,
} from '@prisma/client';

/**
 * Phase 14.4 - betting history (ADR-034). Pure, read-only: describes one
 * player's financial outcome for one match from the records settlement
 * already wrote (`MatchStake`, `Settlement`, the viewer's own
 * `SettlementEntry`). Nothing here computes a fee, a pool or a payout: every
 * amount is copied from a stored record, and a financial outcome is never
 * inferred from the match result.
 *
 * - `FREE`       no `MatchStake`: an ordinary free-play match.
 * - `PENDING`    staked, but no `COMPLETED` settlement yet (awaiting stakes,
 *                in play, settling, or a failed settlement under review).
 * - `WIN`/`LOSS` a completed `WIN` settlement with the viewer's `WINNER`/
 *                `LOSER` entry.
 * - `DRAW`       a completed `DRAW` settlement with a `DRAW_PARTICIPANT` entry.
 * - `REFUND`     a completed `CANCELLED`/`REFUND` settlement with a
 *                `REFUND_RECIPIENT` entry: the stake was returned.
 * - `CANCELLED`  a completed `CANCELLED`/`REFUND` settlement where the viewer
 *                never committed a stake: nothing was charged or returned.
 * - `UNRESOLVED` records that do not fit any of the above. Amounts are left
 *                out rather than guessed.
 */
export const BETTING_OUTCOMES = [
  'WIN',
  'LOSS',
  'DRAW',
  'REFUND',
  'CANCELLED',
  'FREE',
  'PENDING',
  'UNRESOLVED',
] as const;
export type BettingOutcome = (typeof BETTING_OUTCOMES)[number];

/** The outcomes a player may filter by (`UNRESOLVED` is shown, not filtered). */
export const BETTING_OUTCOME_FILTERS = [
  'WIN',
  'LOSS',
  'DRAW',
  'REFUND',
  'CANCELLED',
  'FREE',
  'PENDING',
] as const;
export type BettingOutcomeFilter = (typeof BETTING_OUTCOME_FILTERS)[number];

export interface BettingFinancials {
  currency: string;
  /** The agreed per-player stake (`MatchStake.stakeAmountMinor`). */
  stakeAmountMinor: string;
  stakeStatus: MatchStakeStatus;
  /** Whether the viewer's own stake was actually taken (held). */
  stakeHeld: boolean;
  settlementStatus: SettlementStatus | null;
  settlementOutcome: SettlementOutcome | null;
  /** `Settlement.poolAmountMinor`, once settled. */
  poolAmountMinor: string | null;
  /** `Settlement.platformFeeAmountMinor`, once settled (0 when no fee). */
  platformFeeAmountMinor: string | null;
  /** What was credited back to the viewer's available balance. */
  payoutAmountMinor: string | null;
  /** The viewer's net change: available plus held delta of their entry. */
  netAmountMinor: string | null;
  settledAt: Date | null;
}

export type StakeForHistory = MatchStake & {
  players: MatchStakePlayer[];
  settlement:
    | (Settlement & {
        /** Only the viewer's entries are needed (and loaded). */
        entries: SettlementEntry[];
      })
    | null;
};

const REFUND_OUTCOMES: readonly SettlementOutcome[] = ['CANCELLED', 'REFUND'];

export function describeBetting(
  viewerId: string,
  stake: StakeForHistory | null,
): { outcome: BettingOutcome; financial: BettingFinancials | null } {
  if (!stake) return { outcome: 'FREE', financial: null };

  const viewer = stake.players.find((p) => p.userId === viewerId);
  const settlement = stake.settlement;
  const settled = settlement?.status === 'COMPLETED';

  const financial: BettingFinancials = {
    currency: stake.currency,
    stakeAmountMinor: stake.stakeAmountMinor.toString(),
    stakeStatus: stake.status,
    stakeHeld: viewer?.heldAt != null,
    settlementStatus: settlement?.status ?? null,
    settlementOutcome: settlement?.outcome ?? null,
    poolAmountMinor: settled ? settlement.poolAmountMinor.toString() : null,
    platformFeeAmountMinor: settled
      ? settlement.platformFeeAmountMinor.toString()
      : null,
    payoutAmountMinor: null,
    netAmountMinor: null,
    settledAt: settled ? settlement.completedAt : null,
  };

  if (!viewer) return { outcome: 'UNRESOLVED', financial };
  if (!settlement || !settled) return { outcome: 'PENDING', financial };

  const entries = settlement.entries.filter((e) => e.userId === viewerId);
  if (entries.length > 1) return { outcome: 'UNRESOLVED', financial };
  const entry = entries[0];

  if (!entry) {
    // Cancelled before this player committed: nothing was taken, so nothing
    // came back. Any other settlement without their entry is unexplained.
    if (REFUND_OUTCOMES.includes(settlement.outcome) && viewer.heldAt == null) {
      return {
        outcome: 'CANCELLED',
        financial: {
          ...financial,
          payoutAmountMinor: '0',
          netAmountMinor: '0',
        },
      };
    }
    return { outcome: 'UNRESOLVED', financial };
  }

  let outcome: BettingOutcome = 'UNRESOLVED';
  if (settlement.outcome === 'WIN' && entry.role === 'WINNER') outcome = 'WIN';
  else if (settlement.outcome === 'WIN' && entry.role === 'LOSER') {
    outcome = 'LOSS';
  } else if (
    settlement.outcome === 'DRAW' &&
    entry.role === 'DRAW_PARTICIPANT'
  ) {
    outcome = 'DRAW';
  } else if (
    REFUND_OUTCOMES.includes(settlement.outcome) &&
    entry.role === 'REFUND_RECIPIENT'
  ) {
    outcome = 'REFUND';
  }
  if (outcome === 'UNRESOLVED') return { outcome, financial };

  return {
    outcome,
    financial: {
      ...financial,
      payoutAmountMinor: entry.availableDeltaMinor.toString(),
      netAmountMinor: (
        entry.availableDeltaMinor + entry.heldDeltaMinor
      ).toString(),
    },
  };
}
