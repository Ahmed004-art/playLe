import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/features/penalty_shootout/penalty_models.dart';
import 'package:playle_mobile/features/penalty_shootout/penalty_screen.dart';

import '../../core/match/fake_match_repository.dart'
    show buildTestStake, buildTestSettlement;

const _me = 'user-1';
const _them = 'user-2';

Map<String, dynamic> _kick(
  int number,
  String kicker,
  String shot,
  String dive,
) => {
  'number': number,
  'kickerUserId': kicker,
  'keeperUserId': kicker == _me ? _them : _me,
  'shot': shot,
  'dive': dive,
  'scored': shot != dive,
};

/// The view the server sends to `_me`.
MatchInfo _match({
  List<Map<String, dynamic>> kicks = const [],
  bool keeperHasChosen = false,
  String? pendingDive,
  String status = 'ACTIVE',
  String? winnerUserId,
  bool isDraw = false,
  String? terminationReason,
}) {
  final finished = status == 'COMPLETED';
  final kicker = kicks.length.isEven ? _me : _them;
  final goals = [
    kicks.where((k) => k['kickerUserId'] == _me && k['scored'] == true).length,
    kicks
        .where((k) => k['kickerUserId'] == _them && k['scored'] == true)
        .length,
  ];
  return MatchInfo(
    id: 'match-1',
    gameId: 'penalty_shootout',
    status: status,
    stateVersion: kicks.length * 2,
    state: {
      'playerOrder': [_me, _them],
      'kicks': kicks,
      'goals': goals,
      'kickerUserId': finished ? null : kicker,
      'keeperUserId': finished ? null : (kicker == _me ? _them : _me),
      'keeperHasChosen': keeperHasChosen,
      'pendingDive': ?pendingDive,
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
  Future<void> Function(String)? onChoose,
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
        child: PenaltyShootoutScreen(
          match: match,
          currentUserId: _me,
          lastRejection: lastRejection,
          onChoose: onChoose ?? (_) async {},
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
    tester.widget<Text>(find.byKey(PenaltyKeys.prompt)).data!;

void main() {
  group('PenaltyShootoutView', () {
    test('parses the server view and derives whose choice is awaited', () {
      final view = PenaltyShootoutView.fromJson(
        _match(
          kicks: [_kick(1, _me, 'LEFT', 'RIGHT')],
          keeperHasChosen: true,
        ).state,
      );

      expect(view.goalsFor(_me), 1);
      expect(view.kicksBy(_me).single.scored, isTrue);
      expect(view.kickNumber, 2);
      expect(view.kickerUserId, _them);
      expect(view.awaitingUserId, _them);
      expect(view.pendingDive, isNull);
      expect(view.inSuddenDeath, isFalse);
    });
  });

  group('PenaltyShootoutScreen', () {
    testWidgets('as kicker, waits for the goalkeeper with the goal disabled', (
      tester,
    ) async {
      final chosen = <String>[];
      await tester.pumpWidget(
        _wrap(_match(), onChoose: (d) async => chosen.add(d)),
      );

      expect(_promptText(tester), contains('The goalkeeper is choosing'));
      await tester.tap(find.byKey(PenaltyKeys.zone('LEFT')));
      await tester.pump();
      expect(chosen, isEmpty);
    });

    testWidgets('as kicker, shoots once the goalkeeper has chosen', (
      tester,
    ) async {
      final chosen = <String>[];
      await tester.pumpWidget(
        _wrap(
          _match(keeperHasChosen: true),
          onChoose: (d) async => chosen.add(d),
        ),
      );

      expect(_promptText(tester), contains('Choose where to shoot'));
      await tester.tap(find.byKey(PenaltyKeys.zone('RIGHT')));
      await tester.pump();
      expect(chosen, ['RIGHT']);
    });

    testWidgets('as goalkeeper, dives, then sees only their own choice', (
      tester,
    ) async {
      final chosen = <String>[];
      final kicks = [_kick(1, _me, 'LEFT', 'RIGHT')];
      await tester.pumpWidget(
        _wrap(_match(kicks: kicks), onChoose: (d) async => chosen.add(d)),
      );
      expect(_promptText(tester), contains('Choose where to dive'));
      await tester.tap(find.byKey(PenaltyKeys.zone('CENTER')));
      await tester.pump();
      expect(chosen, ['CENTER']);

      await tester.pumpWidget(
        _wrap(
          _match(kicks: kicks, keeperHasChosen: true, pendingDive: 'CENTER'),
        ),
      );
      expect(_promptText(tester), contains('you dived centre'));
      expect(
        find.bySemanticsLabel(RegExp('^Centre, your choice')),
        findsOneWidget,
      );
    });

    testWidgets('shows the score, every kick, and the last kick revealed', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrap(
          _match(
            kicks: [
              _kick(1, _me, 'LEFT', 'RIGHT'),
              _kick(2, _them, 'CENTER', 'CENTER'),
            ],
          ),
        ),
      );

      expect(find.text('You 1 - 0 Opponent'), findsOneWidget);
      expect(
        find.text('Kick 2: saved! They shot centre, the keeper dived centre.'),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(PenaltyKeys.kickMarks(_me)),
          matching: find.bySemanticsLabel('Goal'),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(PenaltyKeys.kickMarks(_them)),
          matching: find.bySemanticsLabel('Saved'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('labels sudden death', (tester) async {
      final kicks = [
        for (var i = 0; i < 10; i++)
          _kick(i + 1, i.isEven ? _me : _them, 'LEFT', 'RIGHT'),
      ];
      await tester.pumpWidget(_wrap(_match(kicks: kicks)));
      expect(_promptText(tester), startsWith('Sudden death, kick 11'));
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

      expect(find.byKey(PenaltyKeys.prompt), findsNothing);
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
        testWidgets('$name @${scale}x: in play, every zone tappable', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final chosen = <String>[];
          await tester.pumpWidget(
            _wrap(
              _match(keeperHasChosen: true),
              onChoose: (d) async => chosen.add(d),
              financial: MatchFinancialInfo(
                stake: buildTestStake(status: 'ACTIVE'),
                settlement: null,
              ),
              textScale: scale,
            ),
          );
          expect(tester.takeException(), isNull);
          for (final direction in penaltyDirections) {
            final zone = find.byKey(PenaltyKeys.zone(direction));
            await tester.ensureVisible(zone);
            await tester.pump();
            expect(tester.getSize(zone).height, greaterThanOrEqualTo(40));
            await tester.tap(zone);
            await tester.pump();
          }
          expect(chosen, penaltyDirections);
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
                kicks: [_kick(1, _me, 'LEFT', 'RIGHT')],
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
