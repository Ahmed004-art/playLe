import 'package:flutter/foundation.dart';

import '../games/game_models.dart';
import '../games/games_repository.dart';
import '../logging/app_logger.dart';
import '../social/social_errors.dart';
import '../social/social_models.dart';
import 'betting_history_state.dart';
import 'betting_models.dart';
import 'betting_repository.dart';

/// Owns the signed-in player's betting history for one screen (Phase 14.4).
///
/// One request per page of `GET /matches/betting-history`, with the current
/// [filter]; opponent names come with each row from the server, and game
/// names from `GET /games` once. Changing the filter reloads from the first
/// page, and a response for an older filter is dropped, so rows from two
/// filters never mix. Like the match history controller it never
/// double-fetches and ignores anything that arrives after [dispose].
class BettingHistoryController extends ChangeNotifier {
  BettingHistoryController(
    this._repository,
    this._games, {
    required this.myUserId,
    this.pageSize = 20,
  });

  final BettingRepository _repository;
  final GamesRepository _games;
  final String myUserId;
  final int pageSize;

  BettingHistoryState _state = const BettingHistoryLoading();
  BettingHistoryState get state => _state;

  BettingHistoryFilter _filter = const BettingHistoryFilter();
  BettingHistoryFilter get filter => _filter;

  /// The catalog, for the game filter; empty until (and unless) it loads.
  List<GameInfo> get games => _gameList;
  List<GameInfo> _gameList = const [];
  Map<String, String> _gameNames = const {};
  bool _gamesRequested = false;

  final List<BettingHistoryEntry> _entries = [];
  String? _nextCursor;

  /// Bumped on every first-page load; a response for an older one is stale.
  int _generation = 0;
  bool _loadingMore = false;
  bool _disposed = false;

  /// Loads (or reloads) the first page for the current filter.
  Future<void> load() async {
    final generation = ++_generation;
    _loadingMore = false;
    _setState(const BettingHistoryLoading());
    try {
      await _resolveGames();
      final page = await _repository.getHistory(
        filter: _filter,
        limit: pageSize,
      );
      if (generation != _generation) return;
      _entries
        ..clear()
        ..addAll(page.items);
      _nextCursor = page.nextCursor;
      _setState(_loaded());
    } catch (e) {
      if (generation != _generation) return;
      AppLogger.instance.warning('Failed to load betting history: $e');
      if (classifyFailure(e) == SocialFailureKind.unauthorized) {
        _setState(const BettingHistoryUnauthorized());
      } else {
        _setState(BettingHistoryError(friendlyFailureMessage(e)));
      }
    }
  }

  /// Applies [next] and reloads from the first page.
  Future<void> setFilter(BettingHistoryFilter next) {
    _filter = next;
    return load();
  }

  /// Loads the next page, if there is one.
  Future<void> loadMore() async {
    final cursor = _nextCursor;
    if (_loadingMore || cursor == null || _state is! BettingHistoryLoaded) {
      return;
    }
    final generation = _generation;
    _loadingMore = true;
    _setState(_loaded(isLoadingMore: true));
    try {
      final page = await _repository.getHistory(
        filter: _filter,
        cursor: cursor,
        limit: pageSize,
      );
      if (generation != _generation) return;
      final known = _entries.map((e) => e.id).toSet();
      _entries.addAll(page.items.where((e) => !known.contains(e.id)));
      _nextCursor = page.nextCursor;
      _setState(_loaded());
    } catch (e) {
      if (generation != _generation) return;
      AppLogger.instance.warning('Failed to load more betting history: $e');
      if (classifyFailure(e) == SocialFailureKind.unauthorized) {
        _setState(const BettingHistoryUnauthorized());
      } else {
        _setState(_loaded(loadMoreError: friendlyFailureMessage(e)));
      }
    } finally {
      if (generation == _generation) _loadingMore = false;
    }
  }

  /// A readable name for [gameId], from the catalog when it has one.
  String gameLabel(String gameId) =>
      _gameNames[gameId] ?? prettyGameName(gameId);

  BettingHistoryLoaded _loaded({
    bool isLoadingMore = false,
    String? loadMoreError,
  }) {
    return BettingHistoryLoaded(
      items: _entries.map(_toItem).toList(),
      hasMore: _nextCursor != null,
      isLoadingMore: isLoadingMore,
      loadMoreError: loadMoreError,
    );
  }

  BettingHistoryItem _toItem(BettingHistoryEntry entry) {
    final opponents = entry.match.playerUserIds
        .where((id) => id != myUserId)
        .toList();
    final named = [for (final id in opponents) ?entry.match.playerLabels[id]];
    final String opponentLabel;
    if (opponents.isEmpty) {
      opponentLabel = 'Unknown opponent';
    } else if (named.length == opponents.length) {
      opponentLabel = named.join(', ');
    } else if (opponents.length == 1) {
      opponentLabel = 'Player unavailable';
    } else {
      opponentLabel = '${opponents.length} opponents';
    }
    return BettingHistoryItem(
      entry: entry,
      gameLabel: gameLabel(entry.match.gameId),
      opponentLabel: opponentLabel,
    );
  }

  /// Best-effort, once: a failure leaves readable fallback names and an
  /// empty game filter.
  Future<void> _resolveGames() async {
    if (_gamesRequested) return;
    _gamesRequested = true;
    try {
      final games = await _games.listGames();
      _gameList = games;
      _gameNames = {for (final game in games) game.id: game.displayName};
    } catch (e) {
      AppLogger.instance.warning('Failed to load game names: $e');
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  void _setState(BettingHistoryState next) {
    if (_disposed) return;
    _state = next;
    notifyListeners();
  }
}
