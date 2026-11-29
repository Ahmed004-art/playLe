import 'dart:async';

import 'package:playle_mobile/core/betting/betting_models.dart';
import 'package:playle_mobile/core/betting/betting_repository.dart';

const bettingMe = '11111111-1111-4111-8111-111111111111';
const bettingOpponent = '22222222-2222-4222-8222-222222222222';

/// A `GET /matches/betting-history` item as JSON, the way the API sends it.
Map<String, dynamic> bettingItemJson({
  String id = 'm1',
  String gameId = 'tic_tac_toe',
  String status = 'COMPLETED',
  String? winnerUserId,
  bool resultIsDraw = false,
  String outcome = 'FREE',
  Map<String, dynamic>? financial,
  String createdAt = '2026-11-20T10:00:00.000Z',
  String opponentName = 'Ada',
}) {
  return {
    'id': id,
    'gameId': gameId,
    'status': status,
    'winnerUserId': winnerUserId,
    'resultIsDraw': resultIsDraw,
    'terminationReason': null,
    'players': [
      {
        'userId': bettingMe,
        'seat': 0,
        'username': 'me',
        'displayName': null,
        'avatarKey': null,
      },
      {
        'userId': bettingOpponent,
        'seat': 1,
        'username': 'ada_l',
        'displayName': opponentName,
        'avatarKey': null,
      },
    ],
    'createdAt': createdAt,
    'completedAt': status == 'COMPLETED' ? createdAt : null,
    'outcome': outcome,
    'financial': financial,
  };
}

Map<String, dynamic> financialJson({
  String stakeAmountMinor = '1000',
  String stakeStatus = 'SETTLED',
  bool stakeHeld = true,
  String? settlementStatus = 'COMPLETED',
  String? settlementOutcome = 'WIN',
  String? pool = '2000',
  String? fee = '200',
  String? payout,
  String? net,
}) {
  return {
    'currency': 'SLE',
    'stakeAmountMinor': stakeAmountMinor,
    'stakeStatus': stakeStatus,
    'stakeHeld': stakeHeld,
    'settlementStatus': settlementStatus,
    'settlementOutcome': settlementOutcome,
    'poolAmountMinor': pool,
    'platformFeeAmountMinor': fee,
    'payoutAmountMinor': payout,
    'netAmountMinor': net,
    'settledAt': settlementStatus == 'COMPLETED'
        ? '2026-11-20T10:05:00.000Z'
        : null,
  };
}

BettingHistoryEntry bettingEntry(Map<String, dynamic> json) =>
    BettingHistoryEntry.fromJson(json);

class BettingRequest {
  const BettingRequest(this.filter, this.cursor);
  final BettingHistoryFilter filter;
  final String? cursor;
}

/// Serves [pages] in order (the last one repeats) and records every request.
class FakeBettingRepository implements BettingRepository {
  List<BettingHistoryPage> pages = [
    const BettingHistoryPage(items: [], nextCursor: null),
  ];
  Object? error;
  final List<BettingRequest> requests = [];

  /// When set, request `i` waits for `gates[i]` before answering.
  List<Completer<void>>? gates;

  @override
  Future<BettingHistoryPage> getHistory({
    BettingHistoryFilter filter = const BettingHistoryFilter(),
    String? cursor,
    int limit = 20,
  }) async {
    final index = requests.length;
    requests.add(BettingRequest(filter, cursor));
    final gate = gates;
    if (gate != null && index < gate.length) {
      await gate[index].future;
    }
    final failure = error;
    if (failure != null) throw failure;
    return pages[index < pages.length ? index : pages.length - 1];
  }
}
