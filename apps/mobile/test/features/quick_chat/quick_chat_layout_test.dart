// Review M1 (PR #42): the incoming quick-chat bubble must never cover the
// match status bar - the turn countdown, the chat button or the report
// button - nor the board, on narrow phones and with long messages.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/chat/quick_chat_controller.dart';
import 'package:playle_mobile/core/chat/quick_chat_scope.dart';
import 'package:playle_mobile/core/chat/quick_chat_widgets.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match/widgets/match_report_scope.dart';
import 'package:playle_mobile/core/match/widgets/match_status_bar.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/core/reports/report_repository.dart';
import 'package:playle_mobile/core/theme/app_theme.dart';
import 'package:playle_mobile/features/ludo/ludo_screen.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_screen.dart';

import '../../core/chat/fake_quick_chat_repository.dart';
import '../../core/social/fake_realtime.dart';

const _me = quickChatTestMe;
const _ids = [_me, 'user-2', 'user-3', 'user-4'];

/// A long sender name and a long message: the worst case for width.
const _longName = 'Bartholomew Kamara-Sesay';
const _longText = "It's not over yet! I'm on a roll! Watch this!";

class _NoReports implements ReportRepository {
  @override
  Future<void> submit({
    required String reportedUserId,
    required ReportReason reason,
    String? description,
    String? matchId,
  }) async {}
}

MatchInfo _ticTacToe() => MatchInfo(
  id: quickChatTestMatch,
  gameId: 'tic_tac_toe',
  status: 'ACTIVE',
  stateVersion: 1,
  state: {
    'board': List<String?>.filled(9, null),
    'playerOrder': [_me, 'user-2'],
    'moveCount': 0,
  },
  winnerUserId: null,
  resultIsDraw: false,
  turnDeadlineAt: DateTime.now().add(const Duration(minutes: 2)),
  players: const [
    MatchPlayerInfo(userId: _me, seat: 0, connected: true),
    MatchPlayerInfo(userId: 'user-2', seat: 1, connected: true),
  ],
);

MatchInfo _ludo() => MatchInfo(
  id: quickChatTestMatch,
  gameId: 'ludo',
  status: 'ACTIVE',
  stateVersion: 1,
  state: {
    'players': [
      for (var i = 0; i < 4; i++)
        {
          'userId': _ids[i],
          'seat': i,
          'tokens': [-1, -1, -1, -1],
          'eliminated': false,
        },
    ],
    'currentIndex': 0,
    'phase': 'ROLL',
    'dice': null,
    'sixesInRow': 0,
    'events': const [],
    'winnerUserId': null,
    'isDraw': false,
    'currentTurnUserId': _me,
    'legalTokens': const [],
  },
  winnerUserId: null,
  resultIsDraw: false,
  supportsDraws: false,
  turnDeadlineAt: DateTime.now().add(const Duration(minutes: 2)),
  players: [
    for (var i = 0; i < 4; i++)
      MatchPlayerInfo(userId: _ids[i], seat: i, connected: true),
  ],
);

Widget _screen(String game, MatchInfo match) => switch (game) {
  'ludo' => LudoScreen(
    match: match,
    currentUserId: _me,
    lastRejection: null,
    onRoll: () async {},
    onMoveToken: (_) async {},
    onExit: () {},
    onResign: () async {},
    financial: const MatchFinancialInfo.empty(),
    onDispute: (_) async {},
  ),
  _ => TicTacToeScreen(
    match: match,
    currentUserId: _me,
    lastRejection: null,
    onMove: (_) async {},
    onExit: () {},
    onResign: () async {},
    onOfferDraw: () async {},
    onAcceptDraw: () async {},
    onRejectDraw: () async {},
  ),
};

/// The game screen as `MatchScreen` wraps it: chat scope and bubble layer
/// outside, report scope inside.
Widget _app(String game, QuickChatController chat, {double textScale = 1.0}) {
  final match = game == 'ludo' ? _ludo() : _ticTacToe();
  return MaterialApp(
    theme: AppTheme.dark,
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: QuickChatScope(
          controller: chat,
          matchActive: true,
          names: {for (final id in _ids.skip(1)) id: _longName},
          child: QuickChatBubbleLayer(
            child: MatchReportScope(
              matchId: match.id,
              repository: _NoReports(),
              players: [
                for (final id in _ids.skip(1).take(match.players.length - 1))
                  ReportablePlayer(userId: id, label: _longName),
              ],
              child: _screen(game, match),
            ),
          ),
        ),
      ),
    ),
  );
}

void _expectApart(Rect bubble, Rect other, String what) {
  expect(
    bubble.overlaps(other),
    isFalse,
    reason: 'the bubble $bubble covers the $what $other',
  );
}

void main() {
  for (final size in const [Size(320, 568), Size(360, 640)]) {
    for (final game in const ['tic_tac_toe', 'ludo']) {
      final label =
          '${game == 'ludo' ? 'four-player Ludo' : 'Tic-Tac-Toe'} '
          'at ${size.width.toInt()} px';

      testWidgets(
        '$label: a long incoming message never covers the status bar',
        (tester) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final ws = FakeWebSocketClient();
          final chat = QuickChatController(
            repository: FakeQuickChatRepository(),
            webSocketClient: ws,
            matchId: quickChatTestMatch,
            myUserId: _me,
          )..start();
          addTearDown(chat.dispose);

          await tester.pumpWidget(_app(game, chat));
          await tester.pump();

          // Everything the bubble must leave visible, before it appears.
          final statusBar = tester.getRect(find.byType(MatchStatusBar));
          final countdown = tester.getRect(
            find.textContaining(RegExp(r'\d+s left')),
          );
          final chatButton = tester.getRect(find.byKey(QuickChatKeys.button));
          final reportButton = tester.getRect(
            find.byKey(const Key('match-report-button')),
          );
          final appBar = tester.getRect(find.byType(AppBar));
          final close = tester.getRect(
            find.descendant(
              of: find.byType(AppBar),
              matching: find.byType(IconButton),
            ),
          );

          ws.pushEvent(
            quickChatEvent,
            quickChatMessageJson(id: 'long', sender: 'user-2', text: _longText),
          );
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 250));
          expect(tester.takeException(), isNull);

          final bubble = tester.getRect(find.byKey(QuickChatKeys.bubble));
          _expectApart(bubble, statusBar, 'status bar');
          _expectApart(bubble, countdown, 'turn countdown');
          _expectApart(bubble, chatButton, 'chat button');
          _expectApart(bubble, reportButton, 'report button');
          _expectApart(bubble, close, 'close button');
          // It stays inside the app bar and on screen.
          expect(bubble.top, greaterThanOrEqualTo(appBar.top));
          expect(bubble.bottom, lessThanOrEqualTo(appBar.bottom));
          expect(bubble.right, lessThanOrEqualTo(size.width));
          // The status bar did not move: nothing was pushed aside.
          expect(tester.getRect(find.byType(MatchStatusBar)), statusBar);

          // The long message is cut short, not wrapped onto a second line.
          final text = tester.widget<Text>(
            find.descendant(
              of: find.byKey(QuickChatKeys.bubble),
              matching: find.byType(Text),
            ),
          );
          expect(text.maxLines, 1);
          expect(text.overflow, TextOverflow.ellipsis);

          // The status-bar controls still work while it shows.
          await tester.tap(find.byKey(QuickChatKeys.button));
          await tester.pumpAndSettle();
          expect(find.byKey(QuickChatKeys.sheet), findsOneWidget);
          Navigator.of(tester.element(find.byKey(QuickChatKeys.sheet))).pop();
          await tester.pumpAndSettle();

          // Still a four-second bubble.
          await tester.pump(QuickChatBubbleLayer.showFor);
          await tester.pumpAndSettle();
          expect(find.byKey(QuickChatKeys.bubble), findsNothing);
        },
      );
    }
  }

  testWidgets('at a large text size the bubble shrinks to fit the app bar', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final ws = FakeWebSocketClient();
    final chat = QuickChatController(
      repository: FakeQuickChatRepository(),
      webSocketClient: ws,
      matchId: quickChatTestMatch,
      myUserId: _me,
    )..start();
    addTearDown(chat.dispose);

    await tester.pumpWidget(_app('tic_tac_toe', chat, textScale: 2.0));
    await tester.pump();
    final statusBar = tester.getRect(find.byType(MatchStatusBar));
    final appBar = tester.getRect(find.byType(AppBar));

    ws.pushEvent(
      quickChatEvent,
      quickChatMessageJson(id: 'big', sender: 'user-2', text: _longText),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    expect(tester.takeException(), isNull);

    final bubble = tester.getRect(find.byKey(QuickChatKeys.bubble));
    _expectApart(bubble, statusBar, 'status bar');
    expect(bubble.top, greaterThanOrEqualTo(appBar.top));
    expect(bubble.bottom, lessThanOrEqualTo(appBar.bottom));
    await tester.pump(QuickChatBubbleLayer.showFor);
    await tester.pumpAndSettle();
  });
}
