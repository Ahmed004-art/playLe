import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/betting/betting_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';

import 'fake_betting_repository.dart';

const _me = bettingMe;
const _other = bettingOpponent;
final _held = DateTime.utc(2026, 11, 20, 10);

MatchFinancialInfo _info({
  String stakeStatus = 'SETTLED',
  DateTime? myHeldAt,
  String? settlementStatus = 'COMPLETED',
  String outcome = 'WIN',
  String pool = '2000',
  String fee = '200',
  List<SettlementEntryInfo> entries = const [],
}) {
  return MatchFinancialInfo(
    stake: MatchStakeInfo(
      id: 's',
      status: stakeStatus,
      currency: 'SLE',
      stakeAmountMinor: '1000',
      poolAmountMinor: '2000',
      players: [
        MatchStakePlayerInfo(userId: _me, heldAt: myHeldAt),
        MatchStakePlayerInfo(userId: _other, heldAt: _held),
      ],
    ),
    settlement: settlementStatus == null
        ? null
        : SettlementInfo(
            id: 'st',
            outcome: outcome,
            status: settlementStatus,
            currency: 'SLE',
            poolAmountMinor: pool,
            platformFeeAmountMinor: fee,
            entries: entries,
            completedAt: settlementStatus == 'COMPLETED'
                ? DateTime.utc(2026, 11, 20, 10, 5)
                : null,
          ),
  );
}

SettlementEntryInfo _entry(
  String role,
  String available,
  String held, {
  String userId = _me,
}) => SettlementEntryInfo(
  userId: userId,
  role: role,
  availableDeltaMinor: available,
  heldDeltaMinor: held,
);

void main() {
  group('BettingHistoryEntry.fromJson', () {
    test('parses a settled win with every amount as given', () {
      final entry = bettingEntry(
        bettingItemJson(
          outcome: 'WIN',
          winnerUserId: _me,
          financial: financialJson(payout: '1800', net: '800'),
        ),
      );
      expect(entry.outcome, BettingOutcome.win);
      expect(entry.match.playerLabels[_other], 'Ada');
      final f = entry.financial!;
      expect(f.stakeAmountMinor, '1000');
      expect(f.poolAmountMinor, '2000');
      expect(f.platformFeeAmountMinor, '200');
      expect(f.payoutAmountMinor, '1800');
      expect(f.netAmountMinor, '800');
      expect(f.settledAt, DateTime.utc(2026, 11, 20, 10, 5));
    });

    test('a free match has no financial data', () {
      final entry = bettingEntry(bettingItemJson());
      expect(entry.outcome, BettingOutcome.free);
      expect(entry.financial, isNull);
    });

    test('pending amounts stay null, never zero', () {
      final entry = bettingEntry(
        bettingItemJson(
          status: 'ACTIVE',
          outcome: 'PENDING',
          financial: financialJson(
            stakeStatus: 'ACTIVE',
            settlementStatus: null,
            settlementOutcome: null,
            pool: null,
            fee: null,
          ),
        ),
      );
      expect(entry.outcome, BettingOutcome.pending);
      expect(entry.financial!.payoutAmountMinor, isNull);
      expect(entry.financial!.netAmountMinor, isNull);
      expect(entry.financial!.poolAmountMinor, isNull);
    });

    test('an unknown outcome from a newer server is never a win', () {
      final entry = bettingEntry(bettingItemJson(outcome: 'JACKPOT'));
      expect(entry.outcome, BettingOutcome.unresolved);
    });

    test('a malformed financial block is rejected', () {
      final json = bettingItemJson(outcome: 'WIN')..['financial'] = 'oops';
      expect(() => bettingEntry(json), throwsFormatException);
      final missing = bettingItemJson(
        outcome: 'WIN',
        financial: financialJson()..remove('stakeHeld'),
      );
      expect(() => bettingEntry(missing), throwsFormatException);
    });
  });

  group('describeFinancialOutcome (detail screen)', () {
    test('free play', () {
      final r = describeFinancialOutcome(const MatchFinancialInfo.empty(), _me);
      expect(r.outcome, BettingOutcome.free);
      expect(r.financial, isNull);
    });

    test('win: Le10 each, pool Le20, fee Le2, payout Le18, net +Le8', () {
      final r = describeFinancialOutcome(
        _info(
          myHeldAt: _held,
          entries: [
            _entry('WINNER', '1800', '-1000'),
            _entry('LOSER', '0', '-1000', userId: _other),
          ],
        ),
        _me,
      );
      expect(r.outcome, BettingOutcome.win);
      expect(r.financial!.poolAmountMinor, '2000');
      expect(r.financial!.platformFeeAmountMinor, '200');
      expect(r.financial!.payoutAmountMinor, '1800');
      expect(r.financial!.netAmountMinor, '800');
    });

    test('loss: payout 0, net minus the stake', () {
      final r = describeFinancialOutcome(
        _info(
          myHeldAt: _held,
          entries: [
            _entry('LOSER', '0', '-1000'),
            _entry('WINNER', '1800', '-1000', userId: _other),
          ],
        ),
        _me,
      );
      expect(r.outcome, BettingOutcome.loss);
      expect(r.financial!.payoutAmountMinor, '0');
      expect(r.financial!.netAmountMinor, '-1000');
    });

    test('draw: stake returned, net 0, no fee', () {
      final r = describeFinancialOutcome(
        _info(
          myHeldAt: _held,
          outcome: 'DRAW',
          fee: '0',
          entries: [_entry('DRAW_PARTICIPANT', '1000', '-1000')],
        ),
        _me,
      );
      expect(r.outcome, BettingOutcome.draw);
      expect(r.financial!.netAmountMinor, '0');
      expect(r.financial!.platformFeeAmountMinor, '0');
    });

    test('refund, and cancelled before my stake was taken', () {
      final refund = describeFinancialOutcome(
        _info(
          stakeStatus: 'REFUNDED',
          myHeldAt: _held,
          outcome: 'CANCELLED',
          fee: '0',
          entries: [_entry('REFUND_RECIPIENT', '1000', '-1000')],
        ),
        _me,
      );
      expect(refund.outcome, BettingOutcome.refund);
      expect(refund.financial!.payoutAmountMinor, '1000');
      expect(refund.financial!.netAmountMinor, '0');

      final notCharged = describeFinancialOutcome(
        _info(
          stakeStatus: 'REFUNDED',
          outcome: 'CANCELLED',
          fee: '0',
          entries: [
            _entry('REFUND_RECIPIENT', '1000', '-1000', userId: _other),
          ],
        ),
        _me,
      );
      expect(notCharged.outcome, BettingOutcome.cancelled);
      expect(notCharged.financial!.stakeHeld, isFalse);
      expect(notCharged.financial!.netAmountMinor, '0');
    });

    test('no settlement, or one not completed, is pending with no amounts', () {
      for (final info in [
        _info(myHeldAt: _held, stakeStatus: 'ACTIVE', settlementStatus: null),
        _info(myHeldAt: _held, settlementStatus: 'PENDING'),
        _info(myHeldAt: _held, settlementStatus: 'FAILED'),
      ]) {
        final r = describeFinancialOutcome(info, _me);
        expect(r.outcome, BettingOutcome.pending);
        expect(r.financial!.poolAmountMinor, isNull);
        expect(r.financial!.payoutAmountMinor, isNull);
        expect(r.financial!.netAmountMinor, isNull);
      }
    });

    test("another player's entry never decides mine", () {
      final r = describeFinancialOutcome(
        _info(
          myHeldAt: _held,
          entries: [_entry('WINNER', '1800', '-1000', userId: _other)],
        ),
        _me,
      );
      expect(r.outcome, BettingOutcome.unresolved);
      expect(r.financial!.netAmountMinor, isNull);
    });

    test('inconsistent records are unresolved', () {
      final r = describeFinancialOutcome(
        _info(
          myHeldAt: _held,
          outcome: 'DRAW',
          entries: [_entry('WINNER', '1800', '-1000')],
        ),
        _me,
      );
      expect(r.outcome, BettingOutcome.unresolved);
    });
  });

  group('BettingHistoryFilter.toQuery', () {
    test('is empty with no filters', () {
      expect(const BettingHistoryFilter().toQuery(), isEmpty);
    });

    test('sends whole local days as UTC instants', () {
      final query = BettingHistoryFilter(
        outcome: BettingOutcome.refund,
        gameId: 'checkers',
        from: DateTime(2026, 11, 1),
        to: DateTime(2026, 11, 3),
      ).toQuery();
      expect(query['outcome'], 'REFUND');
      expect(query['gameId'], 'checkers');
      expect(DateTime.parse(query['from']!).toLocal(), DateTime(2026, 11, 1));
      expect(
        DateTime.parse(query['to']!).toLocal(),
        DateTime(2026, 11, 3, 23, 59, 59, 999),
      );
    });
  });

  group('pending wording uses the match status (review M1)', () {
    BettingFinancials pending(String stakeStatus, {bool held = true}) =>
        BettingFinancials(
          currency: 'SLE',
          stakeAmountMinor: '1000',
          stakeStatus: stakeStatus,
          stakeHeld: held,
        );
    String label(String matchStatus, BettingFinancials f) =>
        bettingOutcomeLabel(BettingOutcome.pending, f, matchStatus);

    test('a match still waiting for stakes is awaiting stakes', () {
      expect(
        label('WAITING', pending('PENDING', held: false)),
        'Awaiting stakes',
      );
      expect(label('WAITING', pending('PENDING')), 'Awaiting stakes');
      expect(label('READY', pending('HELD')), 'Awaiting stakes');
    });

    test('an active match with held stakes is in play', () {
      expect(label('ACTIVE', pending('ACTIVE')), 'In play');
    });

    test(
      'a completed match whose stake is still ACTIVE is settlement pending, never in play',
      () {
        final f = pending('ACTIVE');
        expect(label('COMPLETED', f), 'Settlement pending');
        expect(pendingStage('COMPLETED', f), PendingStage.settlementPending);
        final why = bettingOutcomeExplanation(
          BettingOutcome.pending,
          f,
          'COMPLETED',
        );
        expect(why, contains('has ended'));
        expect(why, isNot(contains('in play')));
        expect(label('COMPLETED', pending('SETTLING')), 'Settlement pending');
      },
    );

    test(
      'a cancelled match with my stake still PENDING and held is refund pending, never awaiting stakes',
      () {
        final f = pending('PENDING');
        expect(label('CANCELLED', f), 'Refund pending');
        expect(label('EXPIRED', f), 'Refund pending');
        final why = bettingOutcomeExplanation(
          BettingOutcome.pending,
          f,
          'CANCELLED',
        );
        expect(why, contains('refunded'));
        expect(why, isNot(contains('confirm')));
      },
    );

    test(
      'a cancelled match that never took my stake says nothing was charged',
      () {
        final f = pending('PENDING', held: false);
        expect(label('CANCELLED', f), 'Cancelled - settling');
        expect(
          bettingOutcomeExplanation(BettingOutcome.pending, f, 'CANCELLED'),
          contains('Nothing was charged'),
        );
      },
    );

    test('an abandoned or unknown-status match is settlement pending', () {
      expect(label('ABANDONED', pending('ACTIVE')), 'Settlement pending');
      expect(label('SOMETHING_NEW', pending('ACTIVE')), 'Settlement pending');
    });

    test('a failed settlement is under review whatever the match status', () {
      expect(label('COMPLETED', pending('FAILED')), 'Settlement under review');
      expect(label('ACTIVE', pending('FAILED')), 'Settlement under review');
    });

    test('settled outcomes are unaffected by the match status', () {
      expect(bettingOutcomeLabel(BettingOutcome.win, null, 'ABANDONED'), 'Won');
    });
  });

  test('formatSignedMinorAmount marks gains only', () {
    expect(formatSignedMinorAmount('800'), '+Le 8.00');
    expect(formatSignedMinorAmount('-1000'), '-Le 10.00');
    expect(formatSignedMinorAmount('0'), 'Le 0.00');
  });
}
