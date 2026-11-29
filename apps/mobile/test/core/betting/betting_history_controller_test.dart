import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/betting/betting_history_controller.dart';
import 'package:playle_mobile/core/betting/betting_history_state.dart';
import 'package:playle_mobile/core/betting/betting_models.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';

import '../games/fake_games_repository.dart';
import 'fake_betting_repository.dart';

BettingHistoryPage _page(List<String> ids, {String? next}) =>
    BettingHistoryPage(
      items: [for (final id in ids) bettingEntry(bettingItemJson(id: id))],
      nextCursor: next,
    );

BettingHistoryController _controller(FakeBettingRepository repo) =>
    BettingHistoryController(repo, FakeGamesRepository(), myUserId: bettingMe);

List<String> _ids(BettingHistoryController c) =>
    (c.state as BettingHistoryLoaded).items.map((i) => i.entry.id).toList();

void main() {
  test('loads the first page and names game and opponent', () async {
    final repo = FakeBettingRepository()
      ..pages = [
        _page(['a']),
      ];
    final c = _controller(repo);
    await c.load();
    final state = c.state as BettingHistoryLoaded;
    expect(state.items.single.gameLabel, 'Tic-Tac-Toe');
    expect(state.items.single.opponentLabel, 'Ada');
    expect(c.games.single.id, 'tic_tac_toe');
  });

  test('a filter change reloads from the first page with it', () async {
    final repo = FakeBettingRepository()
      ..pages = [
        _page(['a'], next: 'a'),
        _page(['b']),
      ];
    final c = _controller(repo);
    await c.load();
    await c.setFilter(const BettingHistoryFilter(outcome: BettingOutcome.win));
    expect(repo.requests, hasLength(2));
    expect(repo.requests.last.cursor, isNull);
    expect(repo.requests.last.filter.outcome, BettingOutcome.win);
    expect(_ids(c), ['b']);
  });

  test('a response for an older filter is dropped', () async {
    final first = Completer<void>();
    final second = Completer<void>();
    final repo = FakeBettingRepository()
      ..pages = [
        _page(['old']),
        _page(['new']),
      ]
      ..gates = [first, second];
    final c = _controller(repo);
    final a = c.load();
    await Future<void>.delayed(Duration.zero);
    final b = c.setFilter(
      const BettingHistoryFilter(outcome: BettingOutcome.loss),
    );
    second.complete();
    await b;
    first.complete();
    await a;
    expect(_ids(c), ['new']);
  });

  test('pages with the cursor and keeps the same filter', () async {
    final repo = FakeBettingRepository()
      ..pages = [
        _page(['a'], next: 'a'),
        _page(['b']),
      ];
    final c = _controller(repo);
    await c.setFilter(const BettingHistoryFilter(gameId: 'tic_tac_toe'));
    await c.loadMore();
    expect(repo.requests.last.cursor, 'a');
    expect(repo.requests.last.filter.gameId, 'tic_tac_toe');
    expect(_ids(c), ['a', 'b']);
    expect((c.state as BettingHistoryLoaded).hasMore, isFalse);
  });

  test('a 401 asks the player to sign in again', () async {
    final repo = FakeBettingRepository()
      ..error = const NetworkException('expired', statusCode: 401);
    final c = _controller(repo);
    await c.load();
    expect(c.state, isA<BettingHistoryUnauthorized>());
  });

  test('any other failure shows a retryable error', () async {
    final repo = FakeBettingRepository()
      ..error = const NetworkException('down', statusCode: 503);
    final c = _controller(repo);
    await c.load();
    expect(c.state, isA<BettingHistoryError>());
  });
}
