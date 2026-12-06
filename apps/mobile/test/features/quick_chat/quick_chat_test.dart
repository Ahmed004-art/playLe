import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/chat/quick_chat_controller.dart';
import 'package:playle_mobile/core/chat/quick_chat_scope.dart';
import 'package:playle_mobile/core/chat/quick_chat_widgets.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match/widgets/match_status_bar.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/core/theme/app_theme.dart';
import 'package:playle_mobile/features/ludo/ludo_screen.dart';

import '../../core/chat/fake_quick_chat_repository.dart';
import '../../core/social/fake_realtime.dart';

const _match = quickChatTestMatch;
const _me = quickChatTestMe;
const _ada = quickChatTestOpponent;
const _msg = quickChatMessageJson;

QuickChatController _controller(
  FakeQuickChatRepository repo,
  FakeWebSocketClient ws,
) => QuickChatController(
  repository: repo,
  webSocketClient: ws,
  matchId: _match,
  myUserId: _me,
);

Future<QuickChatController> _started(
  FakeQuickChatRepository repo,
  FakeWebSocketClient ws,
) async {
  final c = _controller(repo, ws)..start();
  await Future<void>.delayed(Duration.zero);
  return c;
}

MatchStatusBar _statusBar() => const MatchStatusBar(
  leading: Text('You play X'),
  opponentConnected: true,
  isMyTurn: true,
  finished: false,
  opponentName: 'Ada',
);

Widget _host(
  QuickChatController controller, {
  bool matchActive = true,
  Widget? body,
  VoidCallback? onUnderneathTap,
}) {
  return MaterialApp(
    theme: AppTheme.dark,
    home: QuickChatScope(
      controller: controller,
      matchActive: matchActive,
      names: const {_ada: 'Ada', 'user-3': 'Bo'},
      child: QuickChatBubbleLayer(
        child: Scaffold(
          appBar: AppBar(title: const Text('Match')),
          body:
              body ??
              Column(
                children: [
                  _statusBar(),
                  const SizedBox(height: 40),
                  TextButton(
                    key: const Key('underneath'),
                    onPressed: onUnderneathTap,
                    child: const Text('Board'),
                  ),
                ],
              ),
        ),
      ),
    ),
  );
}

void main() {
  late FakeQuickChatRepository repo;
  late FakeWebSocketClient ws;

  setUp(() {
    repo = FakeQuickChatRepository();
    ws = FakeWebSocketClient();
  });

  group('QuickChatController', () {
    test('loads the catalog, chat availability and history', () async {
      repo.history = [_msg(id: 'a'), _msg(id: 'b', sender: _me, second: 1)];
      final c = await _started(repo, ws);
      expect(c.canChat, isTrue);
      // An entry from a category this version does not know is left out.
      expect(c.catalog.map((e) => e.id), [
        'hello',
        'good_luck',
        'bring_it_on',
        'thinking',
        'nice_move',
      ]);
      expect(c.messages.map((m) => m.id), ['a', 'b']);
      // History on first open is not "unread" and shows no bubble.
      expect(c.unread, 0);
      expect(c.latestIncoming, isNull);
      c.dispose();
    });

    test(
      'shows a push for this match once, and ignores other matches and junk',
      () async {
        final c = await _started(repo, ws);
        ws.pushEvent(quickChatEvent, _msg(id: 'x1'));
        ws.pushEvent(quickChatEvent, _msg(id: 'x1'));
        ws.pushEvent(quickChatEvent, _msg(id: 'other', matchId: 'match-2'));
        ws.pushEvent(quickChatEvent, {'id': 'bad'});
        ws.pushEvent(quickChatEvent, 'not a map');
        expect(c.messages.map((m) => m.id), ['x1']);
        expect(c.unread, 1);
        expect(c.latestIncoming?.id, 'x1');

        // The sender's own echo is never unread.
        ws.pushEvent(quickChatEvent, _msg(id: 'mine', sender: _me, second: 2));
        expect(c.unread, 1);
        expect(c.latestIncoming?.id, 'x1');

        c.markRead();
        expect(c.unread, 0);
        c.dispose();
      },
    );

    test(
      'sends a catalog id with a fresh UUID key, and shows it once despite the echo',
      () async {
        final c = await _started(repo, ws);
        await c.send(c.catalog.first);
        expect(repo.sends, hasLength(1));
        expect(repo.sends.single.matchId, _match);
        expect(repo.sends.single.messageId, 'hello');
        expect(
          repo.sends.single.clientMessageId,
          matches(
            RegExp(
              r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
            ),
          ),
        );
        final sentId = 'sent-${repo.sends.single.clientMessageId}';
        ws.pushEvent(
          quickChatEvent,
          _msg(id: sentId, sender: _me, messageId: 'hello', text: 'Hello!'),
        );
        expect(c.messages.map((m) => m.id), [sentId]);
        expect(c.error, isNull);

        await c.send(c.catalog.first);
        expect(
          repo.sends[1].clientMessageId,
          isNot(repo.sends[0].clientMessageId),
        );
        c.dispose();
      },
    );

    test('ignores a second tap while a send is in flight', () async {
      final c = await _started(repo, ws);
      repo.gate = Completer<void>();
      final first = c.send(c.catalog.first);
      await c.send(c.catalog.last);
      expect(repo.sends, hasLength(1));
      repo.gate!.complete();
      await first;
      c.dispose();
    });

    test('retries once with the same key when no reply arrived', () async {
      final c = await _started(repo, ws);
      repo.sendErrors.add(const NetworkException('timeout'));
      await c.send(c.catalog.first);
      expect(repo.sends, hasLength(2));
      expect(repo.sends[0].clientMessageId, repo.sends[1].clientMessageId);
      expect(c.messages, hasLength(1));
      expect(c.error, isNull);
      c.dispose();
    });

    test('a rate-limited send keeps chat available and says why', () async {
      final c = await _started(repo, ws);
      repo.sendErrors.add(const NetworkException('slow', statusCode: 429));
      await c.send(c.catalog.first);
      expect(repo.sends, hasLength(1));
      expect(c.canChat, isTrue);
      expect(c.error, contains('too quickly'));
      c.dispose();
    });

    for (final status in [403, 404, 409]) {
      test('a $status turns chat off', () async {
        final c = await _started(repo, ws);
        repo.sendErrors.add(NetworkException('no', statusCode: status));
        await c.send(c.catalog.first);
        expect(c.canChat, isFalse);
        expect(c.error, contains('not available'));
        await c.send(c.catalog.first);
        expect(repo.sends, hasLength(1));
        c.dispose();
      });
    }

    test('catches up after a reconnect without duplicates', () async {
      repo.history = [_msg(id: 'a')];
      final c = await _started(repo, ws);
      ws.pushEvent(quickChatEvent, _msg(id: 'b', second: 1));
      expect(c.unread, 1);

      // Offline: 'c' was sent meanwhile. The server says `connected` again.
      repo.history = [
        _msg(id: 'a'),
        _msg(id: 'b', second: 1),
        _msg(id: 'c', second: 2),
      ];
      ws.pushEvent('connected', {'userId': _me});
      await Future<void>.delayed(Duration.zero);
      expect(repo.loads, 2);
      expect(c.messages.map((m) => m.id), ['a', 'b', 'c']);
      // The missed message is unread, but gets no passing bubble.
      expect(c.unread, 2);
      expect(c.latestIncoming?.id, 'b');
      c.dispose();
    });

    test(
      're-checks with the server when this match changes, e.g. on elimination',
      () async {
        final c = await _started(repo, ws);
        repo.canChat = false;
        ws.pushEvent('match:state', {'matchId': 'match-2'});
        await Future<void>.delayed(Duration.zero);
        expect(repo.loads, 1);
        expect(c.canChat, isTrue);

        ws.pushEvent('match:state', {'matchId': _match});
        await Future<void>.delayed(Duration.zero);
        expect(repo.loads, 2);
        expect(c.canChat, isFalse);

        ws.pushEvent('match:completed', {'matchId': _match});
        await Future<void>.delayed(Duration.zero);
        expect(repo.loads, 3);
        c.dispose();
      },
    );

    test('keeps only the most recent messages', () async {
      final c = await _started(repo, ws);
      for (var i = 0; i < QuickChatController.maxMessages + 5; i++) {
        ws.pushEvent(quickChatEvent, _msg(id: 'm$i', second: i));
      }
      expect(c.messages, hasLength(QuickChatController.maxMessages));
      expect(c.messages.first.id, 'm5');
      c.dispose();
    });

    test('stops listening when disposed', () async {
      final c = await _started(repo, ws);
      for (final e in [
        quickChatEvent,
        'connected',
        'match:state',
        'match:completed',
      ]) {
        expect(ws.listenerCount(e), 1, reason: e);
      }
      c.dispose();
      for (final e in [
        quickChatEvent,
        'connected',
        'match:state',
        'match:completed',
      ]) {
        expect(ws.listenerCount(e), 0, reason: e);
      }
      ws.pushEvent('connected');
      await Future<void>.delayed(Duration.zero);
      expect(repo.loads, 1);
    });
  });

  group('quick chat in a match', () {
    testWidgets('a status bar outside a chat scope has no chat button', (
      tester,
    ) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: _statusBar())));
      await tester.pump();
      expect(find.byKey(QuickChatKeys.button), findsNothing);
    });

    testWidgets('no button once the match is over or chat is unavailable', (
      tester,
    ) async {
      final c = _controller(repo, ws)..start();
      await tester.pumpWidget(_host(c, matchActive: false));
      await tester.pump();
      expect(find.byKey(QuickChatKeys.button), findsNothing);

      repo.canChat = false;
      c.load();
      await tester.pumpWidget(_host(c));
      await tester.pump();
      await tester.pump();
      expect(find.byKey(QuickChatKeys.button), findsNothing);
      c.dispose();
    });

    testWidgets(
      'the picker groups messages by category, sends with one tap and closes',
      (tester) async {
        final c = _controller(repo, ws)..start();
        await tester.pumpWidget(_host(c));
        await tester.pump();
        ws.pushEvent(quickChatEvent, _msg(id: 'in1'));
        await tester.pump();
        expect(
          find.descendant(
            of: find.byKey(QuickChatKeys.button),
            matching: find.text('1'),
          ),
          findsOneWidget,
        );

        await tester.tap(find.byKey(QuickChatKeys.button));
        await tester.pumpAndSettle();
        expect(find.byKey(QuickChatKeys.sheet), findsOneWidget);
        for (final label in [
          'Friendly',
          'Competitive',
          'Neutral',
          'Reactions',
        ]) {
          expect(find.text(label), findsOneWidget);
        }
        // Recent messages, with the sender's name.
        expect(find.textContaining('Ada: '), findsWidgets);
        // Opening the chat clears the badge.
        expect(c.unread, 0);
        // There is nowhere to type.
        expect(find.byType(TextField), findsNothing);

        await tester.tap(find.byKey(QuickChatKeys.entry('good_luck')));
        await tester.pumpAndSettle();
        expect(repo.sends.single.messageId, 'good_luck');
        expect(find.byKey(QuickChatKeys.sheet), findsNothing);
        expect(c.messages.last.text, 'Good luck!');
        expect(find.byType(SnackBar), findsNothing);
        await tester.pump(QuickChatBubbleLayer.showFor);
        c.dispose();
      },
    );

    testWidgets('a failed send shows a short message', (tester) async {
      final c = _controller(repo, ws)..start();
      repo.sendErrors.add(const NetworkException('slow', statusCode: 429));
      await tester.pumpWidget(_host(c));
      await tester.pump();
      await tester.tap(find.byKey(QuickChatKeys.button));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(QuickChatKeys.entry('hello')));
      await tester.pumpAndSettle();
      expect(
        find.text('You are sending messages too quickly.'),
        findsOneWidget,
      );
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      c.dispose();
    });

    testWidgets(
      'an incoming message passes by in a bubble that never blocks the board',
      (tester) async {
        var taps = 0;
        final c = _controller(repo, ws)..start();
        await tester.pumpWidget(_host(c, onUnderneathTap: () => taps++));
        await tester.pump();
        expect(find.byKey(QuickChatKeys.bubble), findsNothing);

        ws.pushEvent(quickChatEvent, _msg(id: 'in1'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        expect(find.byKey(QuickChatKeys.bubble), findsOneWidget);
        expect(find.text('Ada: Nice move!'), findsOneWidget);

        await tester.tap(
          find.byKey(const Key('underneath')),
          warnIfMissed: false,
        );
        expect(taps, 1);

        // My own messages never pop up.
        ws.pushEvent(quickChatEvent, _msg(id: 'mine', sender: _me, second: 1));
        await tester.pump();
        expect(find.text('You: Nice move!'), findsNothing);

        await tester.pump(QuickChatBubbleLayer.showFor);
        await tester.pumpAndSettle();
        expect(find.byKey(QuickChatKeys.bubble), findsNothing);
        c.dispose();
      },
    );

    testWidgets('fits a small phone with the picker open', (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final c = _controller(repo, ws)..start();
      await tester.pumpWidget(_host(c));
      await tester.pump();
      await tester.tap(find.byKey(QuickChatKeys.button));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      // The sheet scrolls on a short screen.
      await tester.ensureVisible(find.byKey(QuickChatKeys.entry('nice_move')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(QuickChatKeys.entry('nice_move')));
      await tester.pumpAndSettle();
      expect(repo.sends.single.messageId, 'nice_move');
      c.dispose();
    });

    testWidgets('works in a four-player Ludo match, naming each sender', (
      tester,
    ) async {
      final c = _controller(repo, ws)..start();
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.dark,
          home: QuickChatScope(
            controller: c,
            matchActive: true,
            names: const {_ada: 'Ada', 'user-3': 'Bo', 'user-4': 'Cy'},
            child: QuickChatBubbleLayer(
              child: LudoScreen(
                match: _ludoMatch(),
                currentUserId: _me,
                lastRejection: null,
                onRoll: () async {},
                onMoveToken: (_) async {},
                onExit: () {},
                onResign: () async {},
                financial: const MatchFinancialInfo.empty(),
                onDispute: (_) async {},
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byKey(QuickChatKeys.button), findsOneWidget);

      ws.pushEvent(quickChatEvent, _msg(id: 'l1', sender: 'user-3'));
      await tester.pump();
      expect(find.text('Bo: Nice move!'), findsOneWidget);
      ws.pushEvent(
        quickChatEvent,
        _msg(id: 'l2', sender: 'user-4', text: 'Wow!', second: 1),
      );
      await tester.pump();
      expect(find.text('Cy: Wow!'), findsOneWidget);
      expect(c.unread, 2);

      await tester.tap(find.byKey(QuickChatKeys.button));
      await tester.pumpAndSettle();
      expect(find.textContaining('Bo: Nice move!'), findsWidgets);
      await tester.tap(find.byKey(QuickChatKeys.entry('bring_it_on')));
      await tester.pumpAndSettle();
      expect(repo.sends.single.messageId, 'bring_it_on');
      await tester.pump(QuickChatBubbleLayer.showFor);
      c.dispose();
    });
  });
}

MatchInfo _ludoMatch() {
  const ids = [_me, _ada, 'user-3', 'user-4'];
  return MatchInfo(
    id: _match,
    gameId: 'ludo',
    status: 'ACTIVE',
    stateVersion: 1,
    state: {
      'players': [
        for (var i = 0; i < 4; i++)
          {
            'userId': ids[i],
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
    supportsResignation: true,
    supportsDraws: false,
    players: [
      for (var i = 0; i < 4; i++)
        MatchPlayerInfo(userId: ids[i], seat: i, connected: true),
    ],
  );
}
