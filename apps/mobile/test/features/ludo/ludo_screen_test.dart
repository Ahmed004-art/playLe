import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/features/ludo/ludo_models.dart';
import 'package:playle_mobile/features/ludo/ludo_screen.dart';

import '../../core/match/fake_match_repository.dart'
    show buildTestStake, buildTestSettlement;

const _me = 'user-1';
const _ids = ['user-1', 'user-2', 'user-3', 'user-4'];

Map<String, dynamic> _player(
  int index,
  int count, {
  List<int>? tokens,
  bool eliminated = false,
}) => {
  'userId': _ids[index],
  'seat': count == 2 ? [0, 2][index] : index,
  'tokens': tokens ?? [-1, -1, -1, -1],
  'eliminated': eliminated,
};

/// The view the server sends, for `count` players (`_me` is seat 0).
MatchInfo _match({
  int count = 2,
  Map<int, List<int>> tokens = const {},
  Set<int> eliminated = const {},
  int current = 0,
  String phase = 'ROLL',
  int? dice,
  List<int> legalTokens = const [],
  List<Map<String, dynamic>> events = const [],
  String status = 'ACTIVE',
  String? winnerUserId,
  String? terminationReason,
}) {
  final finished = status != 'ACTIVE';
  return MatchInfo(
    id: 'match-1',
    gameId: 'ludo',
    status: status,
    stateVersion: 1,
    state: {
      'players': [
        for (var i = 0; i < count; i++)
          _player(
            i,
            count,
            tokens: tokens[i],
            eliminated: eliminated.contains(i),
          ),
      ],
      'currentIndex': current,
      'phase': phase,
      'dice': dice,
      'sixesInRow': 0,
      'events': events,
      'winnerUserId': winnerUserId,
      'isDraw': false,
      'currentTurnUserId': finished ? null : _ids[current],
      'legalTokens': legalTokens,
    },
    winnerUserId: winnerUserId,
    resultIsDraw: false,
    terminationReason: terminationReason,
    supportsResignation: true,
    supportsDraws: false,
    players: [
      for (var i = 0; i < count; i++)
        MatchPlayerInfo(userId: _ids[i], seat: i, connected: true),
    ],
  );
}

Widget _wrap(
  MatchInfo match, {
  Future<void> Function()? onRoll,
  Future<void> Function(int)? onMoveToken,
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
        child: LudoScreen(
          match: match,
          currentUserId: _me,
          lastRejection: lastRejection,
          onRoll: onRoll ?? () async {},
          onMoveToken: onMoveToken ?? (_) async {},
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
    tester.widget<Text>(find.byKey(LudoKeys.prompt)).data!;

void main() {
  group('board geometry', () {
    test('the track is 52 distinct squares, each next to the one before', () {
      expect(ludoTrack.length, 52);
      expect(ludoTrack.toSet().length, 52);
      for (var i = 0; i < 52; i++) {
        final (r1, c1) = ludoTrack[i];
        final (r2, c2) = ludoTrack[(i + 1) % 52];
        // Neighbouring squares, or a diagonal step at an arm's corner.
        expect((r1 - r2).abs() <= 1 && (c1 - c2).abs() <= 1, isTrue);
      }
    });

    test('each seat starts beside its yard and turns into its home column', () {
      expect(ludoTrack[ludoTrackSquare(0, 0)], (6, 1));
      expect(ludoTrack[ludoTrackSquare(1, 0)], (1, 8));
      expect(ludoTrack[ludoTrackSquare(2, 0)], (8, 13));
      expect(ludoTrack[ludoTrackSquare(3, 0)], (13, 6));
      for (var seat = 0; seat < 4; seat++) {
        final (r, c) = ludoTrack[ludoTrackSquare(seat, ludoLastTrack)];
        final (hr, hc) = ludoHomeColumns[seat].first;
        expect((r - hr).abs() + (c - hc).abs(), 1);
      }
    });

    test('no two tokens of different places share a centre', () {
      final centres = <Offset>{};
      for (var seat = 0; seat < 4; seat++) {
        for (var t = 0; t < 4; t++) {
          centres.add(ludoTokenCenter(seat, t, ludoYard));
        }
      }
      expect(centres.length, 16);
    });
  });

  group('LudoView', () {
    test('parses the server view', () {
      final view = LudoView.fromJson(
        _match(
          count: 3,
          tokens: {
            0: [56, 56, 10, -1],
          },
          eliminated: {2},
          phase: 'MOVE',
          dice: 4,
          legalTokens: [2],
          events: [
            {'kind': 'ROLL', 'userId': _me, 'value': 4},
          ],
        ).state,
      );
      expect(view.players, hasLength(3));
      expect(view.player(_me)!.tokensHome, 2);
      expect(view.player('user-3')!.eliminated, isTrue);
      expect(view.dice, 4);
      expect(view.legalTokens, [2]);
      expect(view.lastRoll, 4);
      expect(view.currentTurnUserId, _me);
    });
  });

  group('LudoScreen', () {
    testWidgets('on my turn, Roll sends a roll', (tester) async {
      var rolls = 0;
      await tester.pumpWidget(_wrap(_match(), onRoll: () async => rolls++));
      expect(_promptText(tester), 'Your turn: roll the die.');
      await tester.ensureVisible(find.byKey(LudoKeys.roll));
      await tester.tap(find.byKey(LudoKeys.roll));
      await tester.pump();
      expect(rolls, 1);
    });

    testWidgets('waiting for another player: Roll is disabled', (tester) async {
      var rolls = 0;
      await tester.pumpWidget(
        _wrap(_match(count: 4, current: 2), onRoll: () async => rolls++),
      );
      expect(_promptText(tester), 'Waiting for Yellow to roll...');
      await tester.ensureVisible(find.byKey(LudoKeys.roll));
      await tester.tap(find.byKey(LudoKeys.roll));
      await tester.pump();
      expect(rolls, 0);
    });

    testWidgets('choosing: a token on the board or a choice button moves it', (
      tester,
    ) async {
      final moved = <int>[];
      await tester.pumpWidget(
        _wrap(
          _match(
            tokens: {
              0: [10, -1, -1, -1],
            },
            phase: 'MOVE',
            dice: 6,
            legalTokens: [0, 1, 2, 3],
          ),
          onMoveToken: (t) async => moved.add(t),
        ),
      );
      expect(_promptText(tester), 'You rolled 6: choose a token to move.');
      expect(find.byKey(LudoKeys.choice(0)), findsOneWidget);
      expect(
        find.bySemanticsLabel(RegExp(r'^Your token 1, .* can move$')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(LudoKeys.token(_me, 0)));
      await tester.pump();
      final choice = find.byKey(LudoKeys.choice(1));
      await tester.ensureVisible(choice);
      await tester.tap(choice);
      await tester.pump();
      expect(moved, [0, 1]);
    });

    testWidgets('an opponent\'s tokens cannot be tapped', (tester) async {
      final moved = <int>[];
      await tester.pumpWidget(
        _wrap(
          _match(
            tokens: {
              1: [5, -1, -1, -1],
            },
            current: 1,
            phase: 'MOVE',
            dice: 3,
            legalTokens: [0],
          ),
          onMoveToken: (t) async => moved.add(t),
        ),
      );
      await tester.tap(
        find.byKey(LudoKeys.token('user-2', 0)),
        warnIfMissed: false,
      );
      await tester.pump();
      expect(moved, isEmpty);
      expect(find.byKey(LudoKeys.choice(0)), findsNothing);
    });

    testWidgets('shows every player, tokens home and who is out', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            count: 4,
            tokens: {
              0: [56, 56, 3, -1],
            },
            eliminated: {3},
            current: 1,
          ),
        ),
      );
      expect(find.bySemanticsLabel('Red, you, 2 of 4 home'), findsOneWidget);
      expect(
        find.bySemanticsLabel('Green, 0 of 4 home, on turn'),
        findsOneWidget,
      );
      expect(
        find.bySemanticsLabel('Blue, 0 of 4 home, eliminated'),
        findsOneWidget,
      );
      // An eliminated player's tokens leave the board.
      expect(find.byKey(LudoKeys.token('user-4', 0)), findsNothing);
      expect(find.byKey(LudoKeys.token('user-3', 0)), findsOneWidget);
    });

    testWidgets('describes recent events, newest first', (tester) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            count: 3,
            current: 1,
            events: [
              {'kind': 'ROLL', 'userId': _me, 'value': 6},
              {
                'kind': 'MOVE',
                'userId': _me,
                'token': 0,
                'from': 7,
                'to': 13,
                'captured': [
                  {'userId': 'user-2', 'token': 0},
                ],
                'auto': false,
              },
              {'kind': 'THIRD_SIX', 'userId': 'user-2'},
              {'kind': 'ELIMINATED', 'userId': 'user-3'},
            ],
          ),
        ),
      );
      expect(find.text('Yellow was eliminated.'), findsOneWidget);
      expect(
        find.text('Green rolled a third 6 in a row: turn over.'),
        findsOneWidget,
      );
      expect(find.text('You captured a token!'), findsOneWidget);
    });

    testWidgets('when I am eliminated I can watch, without controls', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(_match(count: 3, eliminated: {0}, current: 1)),
      );
      expect(
        _promptText(tester),
        'You have been eliminated. You can keep watching.',
      );
      expect(find.text('Resign'), findsNothing);
    });

    testWidgets('a finished match names the winner', (tester) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            count: 4,
            status: 'COMPLETED',
            winnerUserId: 'user-3',
            eliminated: {0},
            terminationReason: 'TURN_TIMEOUT',
          ),
        ),
      );
      expect(find.byKey(LudoKeys.prompt), findsNothing);
      expect(find.text('You were eliminated. Yellow won.'), findsOneWidget);
      expect(find.text('Back to account'), findsOneWidget);
    });

    testWidgets('a win by getting every token home says so', (tester) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            status: 'COMPLETED',
            winnerUserId: _me,
            tokens: {
              0: [56, 56, 56, 56],
            },
          ),
        ),
      );
      expect(find.text('You got all four tokens home!'), findsOneWidget);
    });

    testWidgets('an all-disconnected abandonment says stakes are refunded', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            count: 3,
            status: 'ABANDONED',
            terminationReason: 'ABANDONED_DISCONNECT',
          ),
        ),
      );
      expect(
        find.text('Every remaining player left. All stakes are refunded.'),
        findsOneWidget,
      );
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
        testWidgets('$name @${scale}x: 4 players, roll then every choice', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          var rolls = 0;
          await tester.pumpWidget(
            _wrap(
              _match(count: 4, eliminated: {3}),
              onRoll: () async => rolls++,
              financial: MatchFinancialInfo(
                stake: buildTestStake(status: 'ACTIVE'),
                settlement: null,
              ),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          final roll = find.byKey(LudoKeys.roll);
          await tester.ensureVisible(roll);
          await tester.pump();
          expect(tester.getSize(roll).height, greaterThanOrEqualTo(40));
          await tester.tap(roll);
          await tester.pump();
          expect(rolls, 1);

          final moved = <int>[];
          await tester.pumpWidget(
            _wrap(
              _match(
                count: 4,
                tokens: {
                  0: [10, 20, -1, -1],
                },
                phase: 'MOVE',
                dice: 6,
                legalTokens: [0, 1, 2, 3],
              ),
              onMoveToken: (t) async => moved.add(t),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (var t = 0; t < 4; t++) {
            final choice = find.byKey(LudoKeys.choice(t));
            await tester.ensureVisible(choice);
            await tester.pump();
            expect(tester.getSize(choice).height, greaterThanOrEqualTo(40));
            await tester.tap(choice);
            await tester.pump();
          }
          expect(moved, [0, 1, 2, 3]);
          expect(tester.takeException(), isNull);
        });

        testWidgets('$name @${scale}x: finished and settled', (tester) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(
            _wrap(
              _match(
                count: 3,
                status: 'COMPLETED',
                winnerUserId: _me,
                eliminated: {1, 2},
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
