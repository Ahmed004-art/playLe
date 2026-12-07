import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/notifications/notification_models.dart';
import 'package:playle_mobile/core/notifications/notification_repository.dart';
import 'package:playle_mobile/core/notifications/notifications_controller.dart';
import 'package:playle_mobile/features/notifications/notification_alert_host.dart';
import 'package:playle_mobile/features/notifications/notifications_screen.dart';

import '../../core/social/fake_realtime.dart';

Map<String, dynamic> _json(
  String id, {
  String kind = 'CHALLENGE_RECEIVED',
  bool read = false,
  Map<String, dynamic>? actor = const {
    'id': 'u2',
    'username': 'ama_k',
    'displayName': 'Ama',
    'avatarKey': null,
  },
  String? matchId,
  String? gameId = 'tic_tac_toe',
  String? outcome,
}) => {
  'id': id,
  'kind': kind,
  'read': read,
  'createdAt': DateTime.now().toIso8601String(),
  'actor': actor,
  'matchId': matchId,
  'challengeId': null,
  'gameId': gameId,
  'outcome': outcome,
  'terminationReason': null,
};

class _FakeRepo implements NotificationRepository {
  List<List<AppNotification>> pages = [];
  int count = 0;
  final read = <String>[];
  int markAllCalls = 0;
  int listCalls = 0;
  final cursors = <String?>[];
  AppException? listError;

  @override
  Future<NotificationPage> list({String? cursor, int limit = 20}) async {
    listCalls++;
    cursors.add(cursor);
    final e = listError;
    if (e != null) throw e;
    final index = cursor == null ? 0 : int.parse(cursor);
    final items = index < pages.length ? pages[index] : <AppNotification>[];
    return NotificationPage(
      items: items,
      nextCursor: index + 1 < pages.length ? '${index + 1}' : null,
    );
  }

  @override
  Future<int> unreadCount() async => count;

  @override
  Future<void> markRead(String id) async {
    read.add(id);
    count = count > 0 ? count - 1 : 0;
  }

  @override
  Future<int> markAllRead() async {
    markAllCalls++;
    final n = count;
    count = 0;
    return n;
  }
}

AppNotification _n(
  String id, {
  bool read = false,
  String kind = 'CHALLENGE_RECEIVED',
  String? matchId,
}) => AppNotification.fromJson(
  _json(id, read: read, kind: kind, matchId: matchId),
);

void main() {
  group('AppNotification', () {
    test('says what happened and where it leads, for every kind', () {
      final cases = {
        // Phase 14.7: a new request opens the Requests tab, an accepted one
        // the Friends tab.
        'FRIEND_REQUEST_RECEIVED': (
          'Ama sent you a friend request',
          '/friends?tab=requests',
        ),
        'FRIEND_REQUEST_ACCEPTED': (
          'Ama accepted your friend request',
          '/friends?tab=friends',
        ),
        'CHALLENGE_RECEIVED': (
          'Ama challenged you to Tic Tac Toe',
          '/games/tic_tac_toe?name=Tic+Tac+Toe',
        ),
        'CHALLENGE_ACCEPTED': (
          'Ama accepted your challenge: Tic Tac Toe is ready',
          '/matches/m1',
        ),
        'MATCH_FOUND': ('Match found: Tic Tac Toe against Ama', '/matches/m1'),
      };
      for (final MapEntry(key: kind, value: (message, route))
          in cases.entries) {
        final n = AppNotification.fromJson(
          _json('x', kind: kind, matchId: 'm1'),
        );
        expect(n.message, message, reason: kind);
        expect(n.route, route, reason: kind);
      }
      for (final (outcome, message) in [
        ('WON', 'You won your Tic Tac Toe match'),
        ('LOST', 'You lost your Tic Tac Toe match'),
        ('DRAW', 'Your Tic Tac Toe match was a draw'),
        ('NO_RESULT', 'Your Tic Tac Toe match ended with no result'),
      ]) {
        final n = AppNotification.fromJson(
          _json('r', kind: 'MATCH_RESULT', matchId: 'm1', outcome: outcome),
        );
        expect(n.message, message);
        expect(n.route, '/matches/m1');
      }
    });

    test('an unnamed player reads "A player"; an unknown kind is generic', () {
      expect(
        AppNotification.fromJson(_json('a', actor: null)).message,
        'A player challenged you to Tic Tac Toe',
      );
      final unknown = AppNotification.fromJson(
        _json('b', kind: 'SOMETHING_NEW'),
      );
      expect(unknown.message, 'You have a new notification');
      expect(unknown.route, isNull);
    });
  });

  group('NotificationsController', () {
    test(
      'loads the count on start, follows pushes, and resets on stop',
      () async {
        final repo = _FakeRepo()..count = 3;
        final socket = FakeWebSocketClient();
        final c = NotificationsController(repo, socket);
        final alerts = <AppNotification>[];
        final sub = c.alerts.listen(alerts.add);

        await c.start();
        await c.start(); // idempotent
        expect(c.unreadCount, 3);
        expect(socket.listenerCount('notification:new'), 1);

        socket.pushEvent('notification:new', {
          'notification': _json('n9'),
          'unreadCount': 4,
        });
        await Future<void>.delayed(Duration.zero);
        expect(c.unreadCount, 4);
        expect(alerts.single.id, 'n9');

        socket.pushEvent('notification:new', 'garbage');
        socket.pushEvent('notification:new', {
          'notification': {'id': 1},
        });
        await Future<void>.delayed(Duration.zero);
        expect(alerts, hasLength(1));

        c.stop();
        expect(c.unreadCount, 0);
        expect(socket.listenerCount('notification:new'), 0);
        await sub.cancel();
        c.dispose();
      },
    );

    test('refreshes the count whenever the socket reconnects (L1)', () async {
      final repo = _FakeRepo()..count = 1;
      final socket = FakeWebSocketClient();
      final c = NotificationsController(repo, socket);
      await c.start();
      expect(c.unreadCount, 1);
      expect(socket.listenerCount('connected'), 1);

      // Notifications arrived while the connection was down.
      repo.count = 4;
      socket.pushEvent('connected', {'userId': 'user-1'});
      await Future<void>.delayed(Duration.zero);
      expect(c.unreadCount, 4);

      await c.start(); // still one listener each
      expect(socket.listenerCount('connected'), 1);
      expect(socket.listenerCount('notification:new'), 1);
      c.stop();
      expect(socket.listenerCount('connected'), 0);
      c.dispose();
    });

    test(
      'match-found counts but does not pop up; challenge-accepted does pop up',
      () async {
        final repo = _FakeRepo()..count = 0;
        final socket = FakeWebSocketClient();
        final c = NotificationsController(repo, socket);
        final alerts = <AppNotification>[];
        final sub = c.alerts.listen(alerts.add);
        await c.start();

        socket.pushEvent('notification:new', {
          'notification': _json('m', kind: 'MATCH_FOUND', matchId: 'm1'),
          'unreadCount': 1,
        });
        socket.pushEvent('notification:new', {
          'notification': _json('a', kind: 'CHALLENGE_ACCEPTED', matchId: 'm1'),
          'unreadCount': 2,
        });
        socket.pushEvent('notification:new', {
          'notification': _json('r', kind: 'CHALLENGE_RECEIVED'),
          'unreadCount': 3,
        });
        await Future<void>.delayed(Duration.zero);

        expect(c.unreadCount, 3);
        // MATCH_FOUND stays silent; the challenger is told their challenge
        // was accepted, because nothing else takes them into the match.
        expect(alerts.map((n) => n.id), ['a', 'r']);
        expect(NotificationsController.silentKinds, {'MATCH_FOUND'});
        await sub.cancel();
        c.dispose();
      },
    );

    test('marking read asks the server and refreshes the count', () async {
      final repo = _FakeRepo()..count = 2;
      final c = NotificationsController(repo, FakeWebSocketClient());
      await c.start();
      await c.markRead(_n('a'));
      await c.markRead(_n('b', read: true)); // already read: no call
      expect(repo.read, ['a']);
      expect(c.unreadCount, 1);
      await c.markAllRead();
      expect(c.unreadCount, 0);
      c.dispose();
    });
  });

  group('NotificationsScreen', () {
    Future<(NotificationsController, List<String>)> pump(
      WidgetTester tester,
      _FakeRepo repo,
    ) async {
      final controller = NotificationsController(repo, FakeWebSocketClient());
      final visited = <String>[];
      final router = GoRouter(
        initialLocation: '/notifications',
        routes: [
          GoRoute(
            path: '/notifications',
            builder: (_, _) =>
                NotificationsScreen(repository: repo, controller: controller),
          ),
          GoRoute(
            path: '/matches/:id',
            builder: (_, state) {
              visited.add(state.uri.toString());
              return const Scaffold(body: Text('match page'));
            },
          ),
          GoRoute(
            path: '/games/:id',
            builder: (_, state) {
              visited.add(state.uri.toString());
              return const Scaffold(body: Text('lobby page'));
            },
          ),
        ],
      );
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      await tester.pumpAndSettle();
      return (controller, visited);
    }

    testWidgets(
      'lists notifications, unread marked; tapping marks read and opens it',
      (tester) async {
        final repo = _FakeRepo()
          ..count = 1
          ..pages = [
            [_n('a', kind: 'MATCH_FOUND', matchId: 'm7'), _n('b', read: true)],
          ];
        await pump(tester, repo);

        expect(
          find.text('Match found: Tic Tac Toe against Ama'),
          findsOneWidget,
        );
        expect(find.bySemanticsLabel(RegExp('Unread')), findsOneWidget);
        await tester.tap(find.byKey(NotificationsKeys.item('a')));
        await tester.pumpAndSettle();
        expect(repo.read, ['a']);
        expect(find.text('match page'), findsOneWidget);
      },
    );

    testWidgets('marks all read, and pages with "Load more"', (tester) async {
      final repo = _FakeRepo()
        ..count = 2
        ..pages = [
          [_n('a')],
          [_n('c')],
        ];
      await pump(tester, repo);

      await tester.tap(find.byKey(NotificationsKeys.loadMore));
      await tester.pumpAndSettle();
      expect(repo.cursors, [null, '1']);
      expect(find.byKey(NotificationsKeys.item('c')), findsOneWidget);
      expect(find.byKey(NotificationsKeys.loadMore), findsNothing);

      await tester.tap(find.byKey(NotificationsKeys.markAllRead));
      await tester.pumpAndSettle();
      expect(repo.markAllCalls, 1);
      expect(find.bySemanticsLabel(RegExp('Unread')), findsNothing);
      expect(find.byKey(NotificationsKeys.markAllRead), findsNothing);
    });

    testWidgets('shows an empty inbox, and an error with retry', (
      tester,
    ) async {
      final repo = _FakeRepo()
        ..listError = const NetworkException('offline', statusCode: 503);
      await pump(tester, repo);
      expect(find.text('offline'), findsOneWidget);

      repo.listError = null;
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(find.text('No notifications yet.'), findsOneWidget);
    });
  });

  group('NotificationBell', () {
    testWidgets('shows the unread count, capped at 99+', (tester) async {
      final repo = _FakeRepo()..count = 0;
      final c = NotificationsController(repo, FakeWebSocketClient());
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            appBar: AppBar(actions: [NotificationBell(controller: c)]),
          ),
        ),
      );
      expect(find.byTooltip('Notifications'), findsOneWidget);

      repo.count = 3;
      await c.refreshCount();
      await tester.pump();
      expect(find.text('3'), findsOneWidget);
      expect(find.byTooltip('Notifications, 3 unread'), findsOneWidget);

      repo.count = 250;
      await c.refreshCount();
      await tester.pump();
      expect(find.text('99+'), findsOneWidget);
    });
  });

  group('NotificationAlertHost', () {
    testWidgets('shows each pushed notification app-wide, and View opens it', (
      tester,
    ) async {
      final repo = _FakeRepo()..count = 0;
      final socket = FakeWebSocketClient();
      final c = NotificationsController(repo, socket);
      await c.start();
      final messengerKey = GlobalKey<ScaffoldMessengerState>();
      final opened = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          scaffoldMessengerKey: messengerKey,
          builder: (context, child) => NotificationAlertHost(
            controller: c,
            messengerKey: messengerKey,
            onOpen: opened.add,
            child: child!,
          ),
          home: const Scaffold(body: Text('any screen')),
        ),
      );

      socket.pushEvent('notification:new', {
        'notification': _json(
          'z',
          kind: 'MATCH_RESULT',
          matchId: 'm3',
          outcome: 'WON',
        ),
        'unreadCount': 1,
      });
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('You won your Tic Tac Toe match'), findsOneWidget);

      await tester.tap(find.text('View'));
      await tester.pump();
      expect(opened, ['/matches/m3']);
      expect(repo.read, ['z']);
    });
  });
}
