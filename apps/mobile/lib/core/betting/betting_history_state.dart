import 'betting_models.dart';

/// One row of the betting history, ready to show.
class BettingHistoryItem {
  const BettingHistoryItem({
    required this.entry,
    required this.gameLabel,
    required this.opponentLabel,
  });

  final BettingHistoryEntry entry;
  final String gameLabel;

  /// The opponents' names as the server gave them, or a neutral placeholder.
  final String opponentLabel;

  BettingOutcome get outcome => entry.outcome;
  BettingFinancials? get financial => entry.financial;
}

sealed class BettingHistoryState {
  const BettingHistoryState();
}

class BettingHistoryLoading extends BettingHistoryState {
  const BettingHistoryLoading();
}

class BettingHistoryLoaded extends BettingHistoryState {
  const BettingHistoryLoaded({
    required this.items,
    required this.hasMore,
    this.isLoadingMore = false,
    this.loadMoreError,
  });

  final List<BettingHistoryItem> items;
  final bool hasMore;
  final bool isLoadingMore;

  /// Set when fetching a further page failed; the pages already shown stay.
  final String? loadMoreError;
}

class BettingHistoryError extends BettingHistoryState {
  const BettingHistoryError(this.message);
  final String message;
}

/// The session is no longer valid; the user must sign in again.
class BettingHistoryUnauthorized extends BettingHistoryState {
  const BettingHistoryUnauthorized();
}
