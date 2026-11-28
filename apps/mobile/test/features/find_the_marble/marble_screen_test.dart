import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/features/find_the_marble/marble_models.dart';
import 'package:playle_mobile/features/find_the_marble/marble_screen.dart';

import '../../core/match/fake_match_repository.dart'
    show buildTestStake, buildTestSettlement;

const _me = 'user-1';
const _them = 'user-2';

Map<String, dynamic> _round(int number, int hidden, int guessed) {
  final seeker = number.isOdd ? _me : _them;
  return {
    'number': number,
    'seekerUserId': seeker,
    'hiderUserId': seeker == _me ? _them : _me,
    'hiddenCup': hidden,
    'guessedCup': guessed,
    'found': hidden == guessed,
  };
}

/// The view the server sends to `_me` (`_me` seeks first).
MatchInfo _match({
  List<Map<String, dynamic>> rounds = const [],
  bool hiderHasChosen = false,
  int? pendingCup,
  String status = 'ACTIVE',
  String? winnerUserId,
  bool isDraw = false,
  String? terminationReason,
}) {
  final finished = status == 'COMPLETED';
  final seeker = rounds.length.isEven ? _me : _them;
  int pointsOf(String id) =>
      rounds.where((r) => r['seekerUserId'] == id && r['found'] == true).length;
  final roundNumber = finished ? rounds.length : rounds.length + 1;
  return MatchInfo(
    id: 'match-1',
    gameId: 'find_the_marble',
    status: status,
    stateVersion: rounds.length * 2,
    state: {
      'playerOrder': [_me, _them],
      'rounds': rounds,
      'points': [pointsOf(_me), pointsOf(_them)],
      'seekerUserId': finished ? null : seeker,
      'hiderUserId': finished ? null : (seeker == _me ? _them : _me),
      'hiderHasChosen': hiderHasChosen,
      'roundNumber': roundNumber,
      'inSuddenDeath': roundNumber > 12,
      'pendingCup': ?pendingCup,
      'winnerUserId': winnerUserId,
      'isDraw': isDraw,
    },
    winnerUserId: winnerUserId,
    resultIsDraw: isDraw,
    terminationReason: terminationReason,
    supportsResignation: true,
    supportsDraws: false,
    players: const [
      MatchPlayerInfo(userId: _me, seat: 0, connected: true),
      MatchPlayerInfo(userId: _them, seat: 1, connected: true),
    ],
  );
}

Widget _wrap(
  MatchInfo match, {
  Future<void> Function(int)? onHide,
  Future<void> Function(int)? onGuess,
  MatchFinancialInfo financial = const MatchFinancialInfo.empty(),
  String? lastRejection,
  double textScale = 1.0,
}) {
  return MaterialApp(
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: FindTheMarbleScreen(
          match: match,
          currentUserId: _me,
          lastRejection: lastRejection,
          onHide: onHide ?? (_) async {},
          onGuess: onGuess ?? (_) async {},
          onExit: () {},
          onResign: () async {},
          financial: financial,
          onDispute: (_) async {},
        ),
      ),
    ),
  );
}

String _promptText(WidgetTester tester) =>
    tester.widget<Text>(find.byKey(MarbleKeys.prompt)).data!;

void main() {
  group('FindTheMarbleView', () {
    test('parses the server view and derives whose choice is awaited', () {
      final view = FindTheMarbleView.fromJson(
        _match(rounds: [_round(1, 2, 2)], hiderHasChosen: true).state,
      );

      expect(view.pointsFor(_me), 1);
      expect(view.pointsFor(_them), 0);
      expect(view.roundsSoughtBy(_me).single.found, isTrue);
      expect(view.roundNumber, 2);
      expect(view.seekerUserId, _them);
      expect(view.awaitingUserId, _them);
      expect(view.pendingCup, isNull);
      expect(view.roundLabel, 'Round 2');
    });

    test('nobody is awaited once finished', () {
      final view = FindTheMarbleView.fromJson(
        _match(status: 'COMPLETED', winnerUserId: _me).state,
      );
      expect(view.awaitingUserId, isNull);
    });
  });

  group('FindTheMarbleScreen', () {
    testWidgets('as seeker, waits for the marble to be hidden', (tester) async {
      final guesses = <int>[];
      await tester.pumpWidget(
        _wrap(_match(), onGuess: (c) async => guesses.add(c)),
      );

      expect(_promptText(tester), contains('The marble is being hidden'));
      await tester.tap(find.byKey(MarbleKeys.cup(2)));
      await tester.pump();
      expect(guesses, isEmpty);
    });

    testWidgets('as seeker, guesses once the marble is hidden', (tester) async {
      final guesses = <int>[];
      final hides = <int>[];
      await tester.pumpWidget(
        _wrap(
          _match(hiderHasChosen: true),
          onGuess: (c) async => guesses.add(c),
          onHide: (c) async => hides.add(c),
        ),
      );

      expect(_promptText(tester), contains('Which cup is the marble under?'));
      // The seeker is never shown where the marble is.
      expect(find.bySemanticsLabel(RegExp('marble hidden here')), findsNothing);
      await tester.tap(find.byKey(MarbleKeys.cup(3)));
      await tester.pump();
      expect(guesses, [3]);
      expect(hides, isEmpty);
    });

    testWidgets('as hider, hides the marble, then sees only their own cup', (
      tester,
    ) async {
      final hides = <int>[];
      final rounds = [_round(1, 2, 1)];
      await tester.pumpWidget(
        _wrap(_match(rounds: rounds), onHide: (c) async => hides.add(c)),
      );
      expect(_promptText(tester), contains('Choose a cup for the marble'));
      await tester.tap(find.byKey(MarbleKeys.cup(1)));
      await tester.pump();
      expect(hides, [1]);

      await tester.pumpWidget(
        _wrap(_match(rounds: rounds, hiderHasChosen: true, pendingCup: 1)),
      );
      expect(_promptText(tester), contains('under cup 1'));
      expect(
        find.bySemanticsLabel('Cup 1, marble hidden here'),
        findsOneWidget,
      );
    });

    testWidgets('shows the score, every round, and the last one revealed', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(_match(rounds: [_round(1, 2, 2), _round(2, 3, 1)])),
      );

      expect(find.text('You 1 - 0 Opponent'), findsOneWidget);
      expect(
        find.text(
          'Round 2: missed. They picked cup 1; the marble was under cup 3.',
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(MarbleKeys.marks(_me)),
          matching: find.bySemanticsLabel('Found'),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(MarbleKeys.marks(_them)),
          matching: find.bySemanticsLabel('Missed'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('labels sudden death', (tester) async {
      final twelve = [for (var i = 1; i <= 12; i++) _round(i, 1, 2)];
      await tester.pumpWidget(_wrap(_match(rounds: twelve)));
      expect(_promptText(tester), startsWith('Sudden death, round 13'));
    });

    testWidgets('a finished match shows the result and why it ended', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            status: 'COMPLETED',
            winnerUserId: _them,
            terminationReason: 'TURN_TIMEOUT',
          ),
        ),
      );

      expect(find.byKey(MarbleKeys.prompt), findsNothing);
      expect(find.text('You ran out of time to choose.'), findsOneWidget);
      expect(find.text('Back to account'), findsOneWidget);
    });

    testWidgets('a drawn match says so', (tester) async {
      await tester.pumpWidget(_wrap(_match(status: 'COMPLETED', isDraw: true)));
      expect(find.byKey(MarbleKeys.prompt), findsNothing);
      expect(find.text('Back to account'), findsOneWidget);
    });

    testWidgets('shows a rejection from the server', (tester) async {
      await tester.pumpWidget(
        _wrap(_match(), lastRejection: 'It is not your turn'),
      );
      expect(find.text('It is not your turn'), findsOneWidget);
    });
  });

  group('device configurations', () {
    const devices = {
      'small phone 320x568': Size(320, 568),
      'compact phone 360x640': Size(360, 640),
      'standard phone 390x844': Size(390, 844),
      'large phone 430x932': Size(430, 932),
      'phone landscape 844x390': Size(844, 390),
      'tablet portrait 768x1024': Size(768, 1024),
      'tablet landscape 1024x768': Size(1024, 768),
    };
    for (final MapEntry(key: name, value: size) in devices.entries) {
      for (final scale in const [1.0, 1.5, 2.0]) {
        testWidgets('$name @${scale}x: seeking, every cup tappable', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final guesses = <int>[];
          await tester.pumpWidget(
            _wrap(
              _match(hiderHasChosen: true),
              onGuess: (c) async => guesses.add(c),
              financial: MatchFinancialInfo(
                stake: buildTestStake(status: 'ACTIVE'),
                settlement: null,
              ),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (var cup = 1; cup <= 3; cup++) {
            final target = find.byKey(MarbleKeys.cup(cup));
            await tester.ensureVisible(target);
            await tester.pump();
            expect(tester.getSize(target).height, greaterThanOrEqualTo(40));
            await tester.tap(target);
            await tester.pump();
          }
          expect(guesses, [1, 2, 3]);
          expect(tester.takeException(), isNull);
        });

        testWidgets('$name @${scale}x: hiding, every cup tappable', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final hides = <int>[];
          await tester.pumpWidget(
            _wrap(
              _match(rounds: [_round(1, 1, 1)]),
              onHide: (c) async => hides.add(c),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (var cup = 1; cup <= 3; cup++) {
            final target = find.byKey(MarbleKeys.cup(cup));
            await tester.ensureVisible(target);
            await tester.pump();
            await tester.tap(target);
            await tester.pump();
          }
          expect(hides, [1, 2, 3]);
          expect(tester.takeException(), isNull);
        });

        testWidgets('$name @${scale}x: finished and settled', (tester) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(
            _wrap(
              _match(
                status: 'COMPLETED',
                winnerUserId: _me,
                rounds: [_round(1, 2, 2)],
              ),
              financial: MatchFinancialInfo(
                stake: buildTestStake(status: 'SETTLED'),
                settlement: buildTestSettlement(),
              ),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          final exit = find.text('Back to account');
          await tester.ensureVisible(exit);
          expect(exit.hitTestable(), findsOneWidget);
        });
      }
    }
  });
}
