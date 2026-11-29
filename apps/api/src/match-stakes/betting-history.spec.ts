import { describe, expect, it } from 'vitest';
import type {
  MatchStakePlayer,
  Settlement,
  SettlementEntry,
  SettlementEntryRole,
  SettlementOutcome,
  SettlementStatus,
} from '@prisma/client';
import { describeBetting, type StakeForHistory } from './betting-history.js';

const ME = 'me';
const OTHER = 'other';
const held = new Date('2026-11-01T10:00:00Z');
const settledAt = new Date('2026-11-01T10:05:00Z');

function stakePlayer(userId: string, heldAt: Date | null): MatchStakePlayer {
  return {
    id: `msp-${userId}`,
    matchStakeId: 'stake',
    userId,
    heldAt,
    createdAt: held,
  };
}

function entry(
  role: SettlementEntryRole,
  availableDeltaMinor: bigint,
  heldDeltaMinor: bigint,
  userId = ME,
): SettlementEntry {
  return {
    id: `e-${userId}-${role}`,
    settlementId: 'settlement',
    userId,
    role,
    availableDeltaMinor,
    heldDeltaMinor,
    ledgerEntryId: `l-${userId}-${role}`,
    createdAt: settledAt,
  };
}

function settlement(
  outcome: SettlementOutcome,
  entries: SettlementEntry[],
  opts: {
    status?: SettlementStatus;
    pool?: bigint;
    fee?: bigint;
  } = {},
): Settlement & { entries: SettlementEntry[] } {
  const status = opts.status ?? 'COMPLETED';
  return {
    id: 'settlement',
    matchStakeId: 'stake',
    outcome,
    status,
    currency: 'SLE',
    poolAmountMinor: opts.pool ?? 2000n,
    platformFeeAmountMinor: opts.fee ?? 0n,
    failureReason: null,
    createdAt: settledAt,
    completedAt: status === 'COMPLETED' ? settledAt : null,
    entries,
  };
}

function stake(
  s: StakeForHistory['settlement'],
  opts: {
    status?: StakeForHistory['status'];
    myHeldAt?: Date | null;
    amount?: bigint;
  } = {},
): StakeForHistory {
  return {
    id: 'stake',
    matchId: 'match',
    currency: 'SLE',
    stakeAmountMinor: opts.amount ?? 1000n,
    status: opts.status ?? 'SETTLED',
    failureReason: null,
    createdAt: held,
    heldAt: held,
    cancelledAt: null,
    players: [
      stakePlayer(ME, opts.myHeldAt === undefined ? held : opts.myHeldAt),
      stakePlayer(OTHER, held),
    ],
    settlement: s,
  };
}

describe('describeBetting (Phase 14.4)', () => {
  it('a match with no stake is free play, with no financial data', () => {
    expect(describeBetting(ME, null)).toEqual({
      outcome: 'FREE',
      financial: null,
    });
  });

  it('a win copies pool, fee and payout from the records (Le10 each: pool Le20, fee Le2, payout Le18, net +Le8)', () => {
    const result = describeBetting(
      ME,
      stake(
        settlement('WIN', [entry('WINNER', 1800n, -1000n)], {
          pool: 2000n,
          fee: 200n,
        }),
      ),
    );
    expect(result.outcome).toBe('WIN');
    expect(result.financial).toEqual({
      currency: 'SLE',
      stakeAmountMinor: '1000',
      stakeStatus: 'SETTLED',
      stakeHeld: true,
      settlementStatus: 'COMPLETED',
      settlementOutcome: 'WIN',
      poolAmountMinor: '2000',
      platformFeeAmountMinor: '200',
      payoutAmountMinor: '1800',
      netAmountMinor: '800',
      settledAt,
    });
  });

  it('a loss pays nothing and nets minus the stake', () => {
    const result = describeBetting(
      ME,
      stake(
        settlement('WIN', [entry('LOSER', 0n, -1000n)], {
          pool: 2000n,
          fee: 200n,
        }),
      ),
    );
    expect(result.outcome).toBe('LOSS');
    expect(result.financial?.payoutAmountMinor).toBe('0');
    expect(result.financial?.netAmountMinor).toBe('-1000');
    expect(result.financial?.platformFeeAmountMinor).toBe('200');
  });

  it('a draw returns the stake: net zero, no fee', () => {
    const result = describeBetting(
      ME,
      stake(settlement('DRAW', [entry('DRAW_PARTICIPANT', 1000n, -1000n)])),
    );
    expect(result.outcome).toBe('DRAW');
    expect(result.financial?.payoutAmountMinor).toBe('1000');
    expect(result.financial?.netAmountMinor).toBe('0');
    expect(result.financial?.platformFeeAmountMinor).toBe('0');
  });

  it('a cancelled match that held my stake is a refund', () => {
    const result = describeBetting(
      ME,
      stake(
        settlement('CANCELLED', [entry('REFUND_RECIPIENT', 750n, -750n)], {
          pool: 750n,
        }),
        { status: 'REFUNDED', amount: 750n },
      ),
    );
    expect(result.outcome).toBe('REFUND');
    expect(result.financial?.payoutAmountMinor).toBe('750');
    expect(result.financial?.netAmountMinor).toBe('0');
    expect(result.financial?.stakeHeld).toBe(true);
  });

  it('a cancelled match that never took my stake charged nothing', () => {
    const result = describeBetting(
      ME,
      stake(
        settlement(
          'CANCELLED',
          [entry('REFUND_RECIPIENT', 1000n, -1000n, OTHER)],
          { pool: 1000n },
        ),
        { status: 'REFUNDED', myHeldAt: null },
      ),
    );
    expect(result.outcome).toBe('CANCELLED');
    expect(result.financial?.stakeHeld).toBe(false);
    expect(result.financial?.payoutAmountMinor).toBe('0');
    expect(result.financial?.netAmountMinor).toBe('0');
  });

  it.each([
    ['no settlement yet', null, 'ACTIVE' as const],
    [
      'a settlement still pending',
      settlement('WIN', [], { status: 'PENDING' }),
      'SETTLING' as const,
    ],
    [
      'a failed settlement',
      settlement('WIN', [], { status: 'FAILED' }),
      'FAILED' as const,
    ],
  ])('%s is pending, with no amounts', (_label, s, stakeStatus) => {
    const result = describeBetting(ME, stake(s, { status: stakeStatus }));
    expect(result.outcome).toBe('PENDING');
    expect(result.financial).toMatchObject({
      stakeAmountMinor: '1000',
      stakeStatus,
      poolAmountMinor: null,
      platformFeeAmountMinor: null,
      payoutAmountMinor: null,
      netAmountMinor: null,
      settledAt: null,
    });
  });

  it('is never inferred from another player: only my own entry counts', () => {
    // The opponent's WINNER entry must not make this a win for me.
    const result = describeBetting(
      ME,
      stake(settlement('WIN', [entry('WINNER', 1800n, -1000n, OTHER)])),
    );
    expect(result.outcome).toBe('UNRESOLVED');
    expect(result.financial?.payoutAmountMinor).toBeNull();
    expect(result.financial?.netAmountMinor).toBeNull();
  });

  it.each([
    ['a winner entry on a draw', 'DRAW', 'WINNER'],
    ['a refund entry on a win', 'WIN', 'REFUND_RECIPIENT'],
    ['a draw entry on a cancellation', 'CANCELLED', 'DRAW_PARTICIPANT'],
  ] as const)('inconsistent records (%s) are unresolved', (_l, o, role) => {
    const result = describeBetting(
      ME,
      stake(settlement(o, [entry(role, 1000n, -1000n)])),
    );
    expect(result.outcome).toBe('UNRESOLVED');
    expect(result.financial?.netAmountMinor).toBeNull();
  });

  it('two entries for me are unresolved rather than summed', () => {
    const result = describeBetting(
      ME,
      stake(
        settlement('WIN', [
          entry('WINNER', 1800n, -1000n),
          { ...entry('WINNER', 1800n, -1000n), id: 'dup' },
        ]),
      ),
    );
    expect(result.outcome).toBe('UNRESOLVED');
  });

  it('a stake I am not part of is unresolved', () => {
    expect(describeBetting('stranger', stake(null)).outcome).toBe('UNRESOLVED');
  });
});
