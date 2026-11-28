import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/features/ice_hockey/ice_hockey_models.dart';
import 'package:playle_mobile/features/ice_hockey/ice_hockey_screen.dart';

import '../../core/match/fake_match_repository.dart'
    show buildTestStake, buildTestSettlement;

const _me = 'user-1';
const _them = 'user-2';

Map<String, dynamic> _attack(int number, int lane, int goalie) {
  final attacker = number.isOdd ? _me : _them;
  return {
    'number': number,
    'period': ((number - 1) ~/ 4 + 1).clamp(1, 4),
    'attackerUserId': attacker,
    'defenderUserId': attacker == _me ? _them : _me,
    'lane': lane,
    'goalie': goalie,
    'scored': lane != goalie && lane != goalie + 1,
  };
}

/// The view the server sends to `_me` (`_me` attacks first).
MatchInfo _match({
  List<Map<String, dynamic>> attacks = const [],
  bool defenderHasChosen = false,
  int? pendingGoalie,
  String status = 'ACTIVE',
  String? winnerUserId,
  bool isDraw = false,
  String? terminationReason,
}) {
  final finished = status == 'COMPLETED';
  final attacker = attacks.length.isEven ? _me : _them;
  int goalsOf(String id) => attacks
      .where((a) => a['attackerUserId'] == id && a['scored'] == true)
      .length;
  final period = ((attacks.length) ~/ 4 + 1).clamp(1, 4);
  return MatchInfo(
    id: 'match-1',
    gameId: 'ice_hockey',
    status: status,
    stateVersion: attacks.length * 2,
    state: {
      'playerOrder': [_me, _them],
      'attacks': attacks,
      'goals': [goalsOf(_me), goalsOf(_them)],
      'attackerUserId': finished ? null : attacker,
      'defenderUserId': finished ? null : (attacker == _me ? _them : _me),
      'defenderHasChosen': defenderHasChosen,
      'period': period,
      'inOvertime': period > 3,
      'pendingGoalie': ?pendingGoalie,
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
  Future<void> Function(int)? onShoot,
  Future<void> Function(int)? onPositionGoalie,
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
        child: IceHockeyScreen(
          match: match,
          currentUserId: _me,
          lastRejection: lastRejection,
          onShoot: onShoot ?? (_) async {},
          onPositionGoalie: onPositionGoalie ?? (_) async {},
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
    tester.widget<Text>(find.byKey(IceHockeyKeys.prompt)).data!;

void main() {
  group('IceHockeyView', () {
    test('parses the server view and derives whose choice is awaited', () {
      final view = IceHockeyView.fromJson(
        _match(attacks: [_attack(1, 5, 1)], defenderHasChosen: true).state,
      );

      expect(view.goalsFor(_me), 1);
      expect(view.attacksBy(_me).single.scored, isTrue);
      expect(view.attackNumber, 2);
      expect(view.attackerUserId, _them);
      expect(view.awaitingUserId, _them);
      expect(view.pendingGoalie, isNull);
      expect(view.periodLabel, 'Period 1');
      expect(iceHockeyCoveredLanes(3), [3, 4]);
    });
  });

  group('IceHockeyScreen', () {
    testWidgets('as attacker, waits for the goalie with the lanes disabled', (
      tester,
    ) async {
      final shots = <int>[];
      await tester.pumpWidget(
        _wrap(_match(), onShoot: (l) async => shots.add(l)),
      );

      expect(_promptText(tester), contains('The goalie is getting set'));
      await tester.tap(find.byKey(IceHockeyKeys.lane(3)));
      await tester.pump();
      expect(shots, isEmpty);
    });

    testWidgets('as attacker, shoots once the goalie is positioned', (
      tester,
    ) async {
      final shots = <int>[];
      final goalies = <int>[];
      await tester.pumpWidget(
        _wrap(
          _match(defenderHasChosen: true),
          onShoot: (l) async => shots.add(l),
          onPositionGoalie: (g) async => goalies.add(g),
        ),
      );

      expect(_promptText(tester), contains('Choose a lane'));
      await tester.tap(find.byKey(IceHockeyKeys.lane(4)));
      await tester.pump();
      await tester.tap(find.byKey(IceHockeyKeys.goalie(2)));
      await tester.pump();
      expect(shots, [4]);
      expect(goalies, isEmpty);
    });

    testWidgets('as defender, positions the goalie, then sees only their own '
        'choice', (tester) async {
      final goalies = <int>[];
      final attacks = [_attack(1, 5, 1)];
      await tester.pumpWidget(
        _wrap(
          _match(attacks: attacks),
          onPositionGoalie: (g) async => goalies.add(g),
        ),
      );
      expect(_promptText(tester), contains('Position your goalie'));
      await tester.tap(find.byKey(IceHockeyKeys.goalie(3)));
      await tester.pump();
      expect(goalies, [3]);

      await tester.pumpWidget(
        _wrap(
          _match(attacks: attacks, defenderHasChosen: true, pendingGoalie: 3),
        ),
      );
      expect(_promptText(tester), contains('covers lanes 3 and 4'));
      expect(
        find.bySemanticsLabel(RegExp('lanes 3 and 4, your choice')),
        findsOneWidget,
      );
    });

    testWidgets('shows the score, every attack, and the last one revealed', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(_match(attacks: [_attack(1, 5, 1), _attack(2, 2, 2)])),
      );

      expect(find.text('You 1 - 0 Opponent'), findsOneWidget);
      expect(
        find.text(
          'Attack 2: saved! They shot into lane 2; the goalie covered lanes 2-3.',
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(IceHockeyKeys.marks(_me)),
          matching: find.bySemanticsLabel('Goal'),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(IceHockeyKeys.marks(_them)),
          matching: find.bySemanticsLabel('Saved'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('labels periods and overtime', (tester) async {
      final five = [for (var i = 1; i <= 5; i++) _attack(i, 1, 1)];
      await tester.pumpWidget(_wrap(_match(attacks: five)));
      expect(_promptText(tester), startsWith('Period 2, attack 6'));

      final twelve = [for (var i = 1; i <= 12; i++) _attack(i, 5, 1)];
      await tester.pumpWidget(_wrap(_match(attacks: twelve)));
      expect(_promptText(tester), startsWith('Overtime, attack 13'));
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

      expect(find.byKey(IceHockeyKeys.prompt), findsNothing);
      expect(find.text('You ran out of time to choose.'), findsOneWidget);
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
        testWidgets('$name @${scale}x: attacking, every lane tappable', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final shots = <int>[];
          await tester.pumpWidget(
            _wrap(
              _match(defenderHasChosen: true),
              onShoot: (l) async => shots.add(l),
              financial: MatchFinancialInfo(
                stake: buildTestStake(status: 'ACTIVE'),
                settlement: null,
              ),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (var lane = 1; lane <= 5; lane++) {
            final target = find.byKey(IceHockeyKeys.lane(lane));
            await tester.ensureVisible(target);
            await tester.pump();
            expect(tester.getSize(target).height, greaterThanOrEqualTo(40));
            await tester.tap(target);
            await tester.pump();
          }
          expect(shots, [1, 2, 3, 4, 5]);
          expect(tester.takeException(), isNull);
        });

        testWidgets('$name @${scale}x: defending, every goalie position '
            'tappable', (tester) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final goalies = <int>[];
          await tester.pumpWidget(
            _wrap(
              _match(attacks: [_attack(1, 5, 1)]),
              onPositionGoalie: (g) async => goalies.add(g),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (var p = 1; p <= 4; p++) {
            final target = find.byKey(IceHockeyKeys.goalie(p));
            await tester.ensureVisible(target);
            await tester.pump();
            expect(tester.getSize(target).height, greaterThanOrEqualTo(40));
            await tester.tap(target);
            await tester.pump();
          }
          expect(goalies, [1, 2, 3, 4]);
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
                attacks: [_attack(1, 5, 1)],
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
