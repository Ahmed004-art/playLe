import '../match_stakes/match_stake_models.dart';
import '../social/social_models.dart';
import '../wallet/money_format.dart';

/// Phase 14.4 (ADR-034): a player's financial outcome for one match, exactly
/// as the API's `GET /matches/betting-history` reports it. It is decided from
/// settlement records only - never from who won the game.
enum BettingOutcome {
  win('WIN'),
  loss('LOSS'),
  draw('DRAW'),
  refund('REFUND'),
  cancelled('CANCELLED'),
  free('FREE'),
  pending('PENDING'),
  unresolved('UNRESOLVED');

  const BettingOutcome(this.apiValue);
  final String apiValue;

  /// An unknown value from a newer server is shown as unresolved, never as
  /// a win or a loss.
  static BettingOutcome parse(String? value) {
    for (final outcome in values) {
      if (outcome.apiValue == value) {
        return outcome;
      }
    }
    return BettingOutcome.unresolved;
  }
}

/// The outcomes a player can filter by, in display order.
const List<BettingOutcome> bettingOutcomeFilters = [
  BettingOutcome.win,
  BettingOutcome.loss,
  BettingOutcome.draw,
  BettingOutcome.refund,
  BettingOutcome.free,
  BettingOutcome.pending,
];

/// Mirrors the API's `BettingFinancialsDto`. Amounts are decimal strings of
/// integer minor units, as everywhere else in the app; a `null` amount means
/// the records do not (yet) say, and is shown as such - never as zero.
class BettingFinancials {
  const BettingFinancials({
    required this.currency,
    required this.stakeAmountMinor,
    required this.stakeStatus,
    required this.stakeHeld,
    this.settlementStatus,
    this.settlementOutcome,
    this.poolAmountMinor,
    this.platformFeeAmountMinor,
    this.payoutAmountMinor,
    this.netAmountMinor,
    this.settledAt,
  });

  factory BettingFinancials.fromJson(Map<String, dynamic> json) {
    String? str(String key) {
      final value = json[key];
      if (value == null) return null;
      if (value is String) return value;
      throw FormatException('Expected a string for "$key"');
    }

    String req(String key) =>
        str(key) ?? (throw FormatException('Missing "$key"'));

    final settledAt = str('settledAt');
    final stakeHeld = json['stakeHeld'];
    if (stakeHeld is! bool) {
      throw const FormatException('Expected a boolean for "stakeHeld"');
    }
    return BettingFinancials(
      currency: req('currency'),
      stakeAmountMinor: req('stakeAmountMinor'),
      stakeStatus: req('stakeStatus'),
      stakeHeld: stakeHeld,
      settlementStatus: str('settlementStatus'),
      settlementOutcome: str('settlementOutcome'),
      poolAmountMinor: str('poolAmountMinor'),
      platformFeeAmountMinor: str('platformFeeAmountMinor'),
      payoutAmountMinor: str('payoutAmountMinor'),
      netAmountMinor: str('netAmountMinor'),
      settledAt: settledAt == null ? null : DateTime.parse(settledAt),
    );
  }

  final String currency;

  /// The agreed per-player stake.
  final String stakeAmountMinor;

  /// `MatchStake.status`: `PENDING`, `HELD`, `ACTIVE`, `SETTLING`, `SETTLED`,
  /// `REFUNDED`, `CANCELLED`, `DISPUTED` or `FAILED`.
  final String stakeStatus;

  /// Whether this player's own stake was actually taken.
  final bool stakeHeld;
  final String? settlementStatus;
  final String? settlementOutcome;
  final String? poolAmountMinor;
  final String? platformFeeAmountMinor;
  final String? payoutAmountMinor;
  final String? netAmountMinor;
  final DateTime? settledAt;
}

/// One row of `GET /matches/betting-history`: the match (parsed by the same
/// code as the match history) plus its financial outcome for this player.
class BettingHistoryEntry {
  const BettingHistoryEntry({
    required this.match,
    required this.outcome,
    required this.financial,
  });

  factory BettingHistoryEntry.fromJson(Map<String, dynamic> json) {
    final financial = json['financial'];
    if (financial != null && financial is! Map) {
      throw const FormatException('Expected an object for "financial"');
    }
    return BettingHistoryEntry(
      match: MatchHistoryEntry.fromJson(json),
      outcome: BettingOutcome.parse(json['outcome'] as String?),
      financial: financial == null
          ? null
          : BettingFinancials.fromJson(Map<String, dynamic>.from(financial)),
    );
  }

  final MatchHistoryEntry match;
  final BettingOutcome outcome;

  /// `null` for a free (non-staked) match.
  final BettingFinancials? financial;

  String get id => match.id;
}

class BettingHistoryPage {
  const BettingHistoryPage({required this.items, required this.nextCursor});

  factory BettingHistoryPage.fromJson(Map<String, dynamic> json) {
    final items = json['items'];
    if (items is! List) {
      throw const FormatException('Expected a list for "items"');
    }
    return BettingHistoryPage(
      items: items.map((item) {
        if (item is! Map) {
          throw const FormatException('Expected an object in "items"');
        }
        return BettingHistoryEntry.fromJson(Map<String, dynamic>.from(item));
      }).toList(),
      nextCursor: json['nextCursor'] as String?,
    );
  }

  final List<BettingHistoryEntry> items;
  final String? nextCursor;
}

/// The filters the history screen offers. Dates are whole local days:
/// [from] is the first day included, [to] the last.
class BettingHistoryFilter {
  const BettingHistoryFilter({this.outcome, this.gameId, this.from, this.to});

  final BettingOutcome? outcome;
  final String? gameId;
  final DateTime? from;
  final DateTime? to;

  bool get isEmpty =>
      outcome == null && gameId == null && from == null && to == null;

  BettingHistoryFilter copyWith({
    BettingOutcome? Function()? outcome,
    String? Function()? gameId,
    DateTime? Function()? from,
    DateTime? Function()? to,
  }) {
    return BettingHistoryFilter(
      outcome: outcome == null ? this.outcome : outcome(),
      gameId: gameId == null ? this.gameId : gameId(),
      from: from == null ? this.from : from(),
      to: to == null ? this.to : to(),
    );
  }

  /// Query parameters for the API: local day boundaries sent as UTC instants.
  Map<String, String> toQuery() {
    final start = from;
    final end = to;
    return {
      'outcome': ?outcome?.apiValue,
      'gameId': ?gameId,
      if (start != null)
        'from': DateTime(
          start.year,
          start.month,
          start.day,
        ).toUtc().toIso8601String(),
      if (end != null)
        'to': DateTime(
          end.year,
          end.month,
          end.day + 1,
        ).subtract(const Duration(milliseconds: 1)).toUtc().toIso8601String(),
    };
  }
}

/// "+Le 8.00", "-Le 10.00" or "Le 0.00".
String formatSignedMinorAmount(String minor, {String currency = 'SLE'}) {
  final formatted = formatMinorAmount(minor, currency: currency);
  return BigInt.parse(minor) > BigInt.zero ? '+$formatted' : formatted;
}

/// Where a pending (not yet settled) staked match stands. Decided from the
/// match status first and the stake status second, so a match that has
/// already ended is never described as in play or awaiting stakes while its
/// settlement or refund is still to run (review M1).
enum PendingStage {
  /// The match has not started: players are still confirming stakes.
  awaitingStakes,

  /// The match is being played; the stakes are held.
  inPlay,

  /// The match has ended; its result is still being settled.
  settlementPending,

  /// The match was cancelled; the stake held from this player is still to
  /// be refunded.
  refundPending,

  /// The match was cancelled before this player's stake was taken; the
  /// cancellation is still being settled for whoever did commit.
  cancellationPending,

  /// Settlement was attempted and failed; it is under review.
  underReview,
}

/// The pending stage for a staked match with no completed settlement.
/// [matchStatus] is `Match.status` (`WAITING`, `READY`, `ACTIVE`,
/// `COMPLETED`, `CANCELLED`, `EXPIRED` or `ABANDONED`).
PendingStage pendingStage(String matchStatus, BettingFinancials? f) {
  if (f?.stakeStatus == 'FAILED') {
    return PendingStage.underReview;
  }
  switch (matchStatus) {
    case 'WAITING':
    case 'READY':
      return PendingStage.awaitingStakes;
    case 'ACTIVE':
      return PendingStage.inPlay;
    case 'CANCELLED':
    case 'EXPIRED':
      return f?.stakeHeld == true
          ? PendingStage.refundPending
          : PendingStage.cancellationPending;
    default:
      // COMPLETED, ABANDONED, or a status this app does not know: the match
      // is over (or unknown), so never claim it is still in play.
      return PendingStage.settlementPending;
  }
}

/// The short headline for an outcome. A pending one says what it is waiting
/// for, using [matchStatus] as well as the stake (see [pendingStage]).
String bettingOutcomeLabel(
  BettingOutcome outcome,
  BettingFinancials? f,
  String matchStatus,
) {
  switch (outcome) {
    case BettingOutcome.win:
      return 'Won';
    case BettingOutcome.loss:
      return 'Lost';
    case BettingOutcome.draw:
      return 'Draw';
    case BettingOutcome.refund:
      return 'Refunded';
    case BettingOutcome.cancelled:
      return 'Cancelled';
    case BettingOutcome.free:
      return 'Free match';
    case BettingOutcome.unresolved:
      return 'Under review';
    case BettingOutcome.pending:
      switch (pendingStage(matchStatus, f)) {
        case PendingStage.awaitingStakes:
          return 'Awaiting stakes';
        case PendingStage.inPlay:
          return 'In play';
        case PendingStage.settlementPending:
          return 'Settlement pending';
        case PendingStage.refundPending:
          return 'Refund pending';
        case PendingStage.cancellationPending:
          return 'Cancelled - settling';
        case PendingStage.underReview:
          return 'Settlement under review';
      }
  }
}

/// The label for an outcome filter chip.
String bettingFilterLabel(BettingOutcome outcome) {
  switch (outcome) {
    case BettingOutcome.win:
      return 'Won';
    case BettingOutcome.loss:
      return 'Lost';
    case BettingOutcome.draw:
      return 'Draws';
    case BettingOutcome.refund:
      return 'Refunds';
    case BettingOutcome.free:
      return 'Free';
    case BettingOutcome.pending:
      return 'Pending';
    case BettingOutcome.cancelled:
      return 'Cancelled';
    case BettingOutcome.unresolved:
      return 'Under review';
  }
}

/// One sentence on what happened to the money.
String bettingOutcomeExplanation(
  BettingOutcome outcome,
  BettingFinancials? f,
  String matchStatus,
) {
  final currency = f?.currency ?? 'SLE';
  String money(String? minor) =>
      minor == null ? '-' : formatMinorAmount(minor, currency: currency);
  switch (outcome) {
    case BettingOutcome.win:
      return 'You won the prize pool, less the platform fee.';
    case BettingOutcome.loss:
      return 'Your stake went into the prize pool.';
    case BettingOutcome.draw:
      return 'Draw: your stake of ${money(f?.payoutAmountMinor)} was returned. '
          'No fee is taken on a draw.';
    case BettingOutcome.refund:
      return 'The match was cancelled and your stake of '
          '${money(f?.payoutAmountMinor)} was refunded. No fee was taken.';
    case BettingOutcome.cancelled:
      return 'The match was cancelled before your stake was taken. '
          'Nothing was charged.';
    case BettingOutcome.free:
      return 'A free match: no money was staked.';
    case BettingOutcome.unresolved:
      return "This match's records are being reviewed. "
          'Amounts will appear once they are confirmed.';
    case BettingOutcome.pending:
      switch (pendingStage(matchStatus, f)) {
        case PendingStage.awaitingStakes:
          return f?.stakeHeld == true
              ? 'Your stake is held. Waiting for every player to confirm '
                    'theirs.'
              : 'Waiting for every player, including you, to confirm their '
                    'stake. Nothing has been taken from you yet.';
        case PendingStage.inPlay:
          return 'The match is in play. Your stake is held until it ends.';
        case PendingStage.settlementPending:
          return 'The match has ended and its result is being settled. '
              'Your stake stays held until settlement completes; amounts '
              'will appear then.';
        case PendingStage.refundPending:
          return 'The match was cancelled. Your stake is still held and will '
              'be refunded in full.';
        case PendingStage.cancellationPending:
          return 'The match was cancelled before your stake was taken. '
              'Nothing was charged; the cancellation is still being settled.';
        case PendingStage.underReview:
          return 'Settlement did not complete and is being reviewed. '
              'Your stake stays held until it is resolved.';
      }
  }
}

/// Describes one player's financial outcome from the existing
/// `GET /matches/:id/financial` response, by the same rules as the server's
/// betting history (ADR-034): only this player's own settlement entry
/// decides it, amounts are copied from the records, and anything that does
/// not fit is unresolved rather than guessed.
({BettingOutcome outcome, BettingFinancials? financial})
describeFinancialOutcome(MatchFinancialInfo info, String myUserId) {
  final stake = info.stake;
  if (stake == null) {
    return (outcome: BettingOutcome.free, financial: null);
  }
  final settlement = info.settlement;
  final settled = settlement?.status == 'COMPLETED';
  final me = stake.players.where((p) => p.userId == myUserId).toList();

  BettingFinancials build({String? payout, String? net}) => BettingFinancials(
    currency: stake.currency,
    stakeAmountMinor: stake.stakeAmountMinor,
    stakeStatus: stake.status,
    stakeHeld: me.isNotEmpty && me.first.heldAt != null,
    settlementStatus: settlement?.status,
    settlementOutcome: settlement?.outcome,
    poolAmountMinor: settled ? settlement!.poolAmountMinor : null,
    platformFeeAmountMinor: settled ? settlement!.platformFeeAmountMinor : null,
    payoutAmountMinor: payout,
    netAmountMinor: net,
    settledAt: settled ? settlement!.completedAt : null,
  );

  if (me.isEmpty) {
    return (outcome: BettingOutcome.unresolved, financial: build());
  }
  if (settlement == null || !settled) {
    return (outcome: BettingOutcome.pending, financial: build());
  }

  const refundOutcomes = {'CANCELLED', 'REFUND'};
  final entries = settlement.entries
      .where((e) => e.userId == myUserId)
      .toList();
  if (entries.length > 1) {
    return (outcome: BettingOutcome.unresolved, financial: build());
  }
  if (entries.isEmpty) {
    if (refundOutcomes.contains(settlement.outcome) &&
        me.first.heldAt == null) {
      return (
        outcome: BettingOutcome.cancelled,
        financial: build(payout: '0', net: '0'),
      );
    }
    return (outcome: BettingOutcome.unresolved, financial: build());
  }

  final entry = entries.first;
  final BettingOutcome outcome;
  if (settlement.outcome == 'WIN' && entry.role == 'WINNER') {
    outcome = BettingOutcome.win;
  } else if (settlement.outcome == 'WIN' && entry.role == 'LOSER') {
    outcome = BettingOutcome.loss;
  } else if (settlement.outcome == 'DRAW' && entry.role == 'DRAW_PARTICIPANT') {
    outcome = BettingOutcome.draw;
  } else if (refundOutcomes.contains(settlement.outcome) &&
      entry.role == 'REFUND_RECIPIENT') {
    outcome = BettingOutcome.refund;
  } else {
    return (outcome: BettingOutcome.unresolved, financial: build());
  }

  final net =
      BigInt.parse(entry.availableDeltaMinor) +
      BigInt.parse(entry.heldDeltaMinor);
  return (
    outcome: outcome,
    financial: build(payout: entry.availableDeltaMinor, net: net.toString()),
  );
}
