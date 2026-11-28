// Game & Device Acceptance: every game screen, on every device configuration
// the app targets, in the states a player actually sees.
//
// For each configuration (screen size, orientation, text scale) and state
// (a staked match in play, and a finished one with its settlement) this checks
// that the screen lays out without an overflow or other error, that the board
// is fully on screen and large enough to tap, and that a tap on it reaches the
// game. These are widget tests: they run headless, at logical sizes; they do
// not replace a check on a real device.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/features/checkers/checkers_board.dart';
import 'package:playle_mobile/features/checkers/checkers_models.dart';
import 'package:playle_mobile/features/checkers/checkers_screen.dart';
import 'package:playle_mobile/features/dice/dice_screen.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_board.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_screen.dart';

import '../core/match/fake_match_repository.dart'
    show buildTestStake, buildTestSettlement;

class _Device {
  const _Device(this.name, this.size);
  final String name;
  final Size size;
}

const _devices = [
  _Device('small phone 320x568', Size(320, 568)),
  _Device('compact phone 360x640', Size(360, 640)),
  _Device('standard phone 390x844', Size(390, 844)),
  _Device('large phone 430x932', Size(430, 932)),
  _Device('phone landscape 844x390', Size(844, 390)),
  _Device('tablet portrait 768x1024', Size(768, 1024)),
  _Device('tablet landscape 1024x768', Size(1024, 768)),
];

const _textScales = [1.0, 1.5, 2.0];

/// Smallest acceptable tap target per board cell, in logical pixels.
const _minTicTacToeCell = 48.0;
const _minCheckersSquare = 32.0;

const _players = [
  MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
  MatchPlayerInfo(userId: 'user-2', seat: 1, connected: true),
];

MatchFinancialInfo _staked() => MatchFinancialInfo(
  stake: buildTestStake(status: 'ACTIVE'),
  settlement: null,
);

MatchFinancialInfo _settled() => MatchFinancialInfo(
  stake: buildTestStake(status: 'SETTLED'),
  settlement: buildTestSettlement(),
);

MatchInfo _ticTacToe({required bool finished}) => MatchInfo(
  id: 'match-ttt',
  gameId: 'tic_tac_toe',
  status: finished ? 'COMPLETED' : 'ACTIVE',
  stateVersion: finished ? 5 : 0,
  state: {
    'board': finished
        ? ['X', 'X', 'X', 'O', 'O', null, null, null, null]
        : List<String?>.filled(9, null),
    'playerOrder': ['user-1', 'user-2'],
    'moveCount': finished ? 5 : 0,
  },
  winnerUserId: finished ? 'user-1' : null,
  resultIsDraw: false,
  supportsResignation: true,
  supportsDraws: true,
  turnDeadlineAt: finished
      ? null
      : DateTime.now().add(const Duration(minutes: 1)),
  players: _players,
);

MatchInfo _checkers({required bool finished}) {
  final board = List.generate(
    8,
    (_) => List<Map<String, dynamic>?>.filled(8, null),
  );
  board[2][1] = {'owner': 'user-1', 'king': false};
  board[6][5] = {'owner': 'user-2', 'king': false};
  return MatchInfo(
    id: 'match-chk',
    gameId: 'checkers',
    status: finished ? 'COMPLETED' : 'ACTIVE',
    stateVersion: 1,
    state: {
      'board': board,
      'playerOrder': ['user-1', 'user-2'],
      'currentTurn': 'user-1',
      'mustContinueFrom': null,
      'movesSinceProgress': 0,
    },
    winnerUserId: finished ? 'user-1' : null,
    resultIsDraw: false,
    supportsResignation: true,
    supportsDraws: true,
    turnDeadlineAt: finished
        ? null
        : DateTime.now().add(const Duration(minutes: 1)),
    players: _players,
  );
}

MatchInfo _dice({required bool finished}) => MatchInfo(
  id: 'match-dice',
  gameId: 'dice',
  status: finished ? 'COMPLETED' : 'ACTIVE',
  stateVersion: 1,
  state: {
    'playerOrder': ['user-1', 'user-2'],
    'currentTurn': 'user-1',
    'round': finished ? 3 : 1,
    'roundWins': finished ? [2, 1] : [0, 0],
    'consecutiveTies': 0,
    'pendingRoll': null,
    'attempts': const [],
    'winnerUserId': finished ? 'user-1' : null,
    'isDraw': false,
  },
  winnerUserId: finished ? 'user-1' : null,
  resultIsDraw: false,
  supportsResignation: true,
  supportsDraws: false,
  players: _players,
);

Widget _app(double textScale, Widget screen) => MaterialApp(
  home: Builder(
    builder: (context) => MediaQuery(
      data: MediaQuery.of(
        context,
      ).copyWith(textScaler: TextScaler.linear(textScale)),
      child: screen,
    ),
  ),
);

Future<void> _show(
  WidgetTester tester,
  _Device device,
  double textScale,
  Widget screen,
) async {
  tester.view.physicalSize = device.size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_app(textScale, screen));
  await tester.pump(const Duration(milliseconds: 500));
}

/// The board is fully inside the screen once scrolled to, and big enough.
Future<void> _expectBoardUsable(
  WidgetTester tester,
  Finder board,
  _Device device, {
  required int cellsPerSide,
  required double minCell,
}) async {
  expect(board, findsOneWidget);
  await tester.ensureVisible(board);
  await tester.pump();
  final rect = tester.getRect(board);
  final screen = Offset.zero & device.size;
  expect(
    screen.contains(rect.topLeft) &&
        screen.contains(rect.bottomRight - const Offset(0.01, 0.01)),
    isTrue,
    reason: 'board $rect is not fully on the ${device.size} screen',
  );
  final cell = rect.shortestSide / cellsPerSide;
  expect(
    cell,
    greaterThanOrEqualTo(minCell),
    reason: 'board cells are ${cell.toStringAsFixed(1)} px on ${device.name}',
  );
}

void main() {
  for (final device in _devices) {
    for (final textScale in _textScales) {
      final config = '${device.name} @${textScale}x';

      group(config, () {
        testWidgets(
          'Tic-Tac-Toe in play: lays out, board usable, a tap plays',
          (tester) async {
            final moves = <int>[];
            await _show(
              tester,
              device,
              textScale,
              TicTacToeScreen(
                match: _ticTacToe(finished: false),
                currentUserId: 'user-1',
                lastRejection: null,
                financial: _staked(),
                onMove: (cell) async => moves.add(cell),
                onExit: () {},
                onResign: () async {},
                onOfferDraw: () async {},
                onAcceptDraw: () async {},
                onRejectDraw: () async {},
              ),
            );
            expect(tester.takeException(), isNull);
            final board = find.byType(TicTacToeBoard);
            await _expectBoardUsable(
              tester,
              board,
              device,
              cellsPerSide: 3,
              minCell: _minTicTacToeCell,
            );
            final cell = find.descendant(
              of: board,
              matching: find.byType(InkWell),
            );
            await tester.tap(cell.at(4));
            await tester.pump();
            expect(moves, [4]);
            expect(tester.takeException(), isNull);
          },
        );

        testWidgets(
          'Tic-Tac-Toe finished and settled: lays out, exit reachable',
          (tester) async {
            await _show(
              tester,
              device,
              textScale,
              TicTacToeScreen(
                match: _ticTacToe(finished: true),
                currentUserId: 'user-1',
                lastRejection: 'Not your turn',
                financial: _settled(),
                onMove: (_) async {},
                onExit: () {},
                onResign: () async {},
                onOfferDraw: () async {},
                onAcceptDraw: () async {},
                onRejectDraw: () async {},
                onDispute: (_) async {},
              ),
            );
            expect(tester.takeException(), isNull);
            await _expectBoardUsable(
              tester,
              find.byType(TicTacToeBoard),
              device,
              cellsPerSide: 3,
              minCell: _minTicTacToeCell,
            );
            final exit = find.text('Back to account');
            expect(exit, findsOneWidget);
            await tester.ensureVisible(exit);
            expect(tester.takeException(), isNull);
          },
        );

        testWidgets(
          'Checkers in play: lays out, board usable, select and move',
          (tester) async {
            final moves = <String>[];
            await _show(
              tester,
              device,
              textScale,
              CheckersScreen(
                match: _checkers(finished: false),
                currentUserId: 'user-1',
                lastRejection: null,
                financial: _staked(),
                onMove: (from, to) async =>
                    moves.add('${from.row},${from.col}>${to.row},${to.col}'),
                onExit: () {},
                onResign: () async {},
                onOfferDraw: () async {},
                onAcceptDraw: () async {},
                onRejectDraw: () async {},
              ),
            );
            expect(tester.takeException(), isNull);
            await _expectBoardUsable(
              tester,
              find.byType(CheckersBoard),
              device,
              cellsPerSide: 8,
              minCell: _minCheckersSquare,
            );
            await tester.tap(find.byKey(const ValueKey('square-2-1')));
            await tester.pump();
            await tester.tap(find.byKey(const ValueKey('square-3-0')));
            await tester.pump();
            expect(moves, ['2,1>3,0']);
            expect(tester.takeException(), isNull);
          },
        );

        testWidgets('Checkers finished and settled: lays out, exit reachable', (
          tester,
        ) async {
          await _show(
            tester,
            device,
            textScale,
            CheckersScreen(
              match: _checkers(finished: true),
              currentUserId: 'user-1',
              lastRejection: 'Illegal move',
              financial: _settled(),
              onMove: (_, _) async {},
              onExit: () {},
              onResign: () async {},
              onOfferDraw: () async {},
              onAcceptDraw: () async {},
              onRejectDraw: () async {},
              onDispute: (_) async {},
            ),
          );
          expect(tester.takeException(), isNull);
          await _expectBoardUsable(
            tester,
            find.byType(CheckersBoard),
            device,
            cellsPerSide: 8,
            minCell: _minCheckersSquare,
          );
          final exit = find.text('Back to account');
          expect(exit, findsOneWidget);
          await tester.ensureVisible(exit);
          expect(tester.takeException(), isNull);
        });

        testWidgets('Dice in play: lays out and the roll button works', (
          tester,
        ) async {
          var rolls = 0;
          await _show(
            tester,
            device,
            textScale,
            DiceScreen(
              match: _dice(finished: false),
              currentUserId: 'user-1',
              lastRejection: null,
              financial: _staked(),
              onRoll: () async => rolls++,
              onExit: () {},
              onResign: () async {},
            ),
          );
          expect(tester.takeException(), isNull);
          final roll = find.byKey(DiceKeys.rollButton);
          expect(roll, findsOneWidget);
          await tester.ensureVisible(roll);
          await tester.pump();
          await tester.tap(roll);
          await tester.pump(const Duration(seconds: 2));
          expect(rolls, 1);
          expect(tester.takeException(), isNull);
        });

        testWidgets('Dice finished and settled: lays out, exit reachable', (
          tester,
        ) async {
          await _show(
            tester,
            device,
            textScale,
            DiceScreen(
              match: _dice(finished: true),
              currentUserId: 'user-1',
              lastRejection: null,
              financial: _settled(),
              onRoll: () async {},
              onExit: () {},
              onResign: () async {},
              onDispute: (_) async {},
            ),
          );
          expect(tester.takeException(), isNull);
          final exit = find.text('Back to account');
          expect(exit, findsOneWidget);
          await tester.ensureVisible(exit);
          expect(tester.takeException(), isNull);
        });
      });
    }
  }

  test('checkers fixture move is legal under the real rules', () {
    final state = CheckersBoardState.fromJson(_checkers(finished: false).state);
    expect(
      findLegalDestinations(state, const Coord(2, 1)),
      contains(const Coord(3, 0)),
    );
  });
}
