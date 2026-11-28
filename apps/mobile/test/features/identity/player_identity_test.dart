import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/games/game_icons.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match/widgets/match_status_bar.dart';
import 'package:playle_mobile/core/social/match_history_controller.dart';
import 'package:playle_mobile/core/social/match_history_state.dart';
import 'package:playle_mobile/core/social/social_models.dart';
import 'package:playle_mobile/core/widgets/avatar_presets.dart';
import 'package:playle_mobile/core/widgets/player_avatar.dart';
import 'package:playle_mobile/features/ice_hockey/ice_hockey_screen.dart';
import 'package:playle_mobile/features/ludo/ludo_screen.dart';

import '../../core/games/fake_games_repository.dart';
import '../../core/social/fake_social_repository.dart';

/// Phase 14.1 (ADR-031): player names and preset avatars across the app.
void main() {
  group('MatchPlayerInfo', () {
    test('reads the names the server gives, preferring the display name', () {
      final named = MatchPlayerInfo.fromJson({
        'userId': 'u2',
        'seat': 1,
        'connected': true,
        'username': 'ama_k',
        'displayName': 'Ama Kamara',
        'avatarKey': 'rocket',
      });
      expect(named.label, 'Ama Kamara');
      expect(named.avatarKey, 'rocket');

      final usernameOnly = MatchPlayerInfo.fromJson({
        'userId': 'u3',
        'seat': 2,
        'connected': true,
        'username': 'kofi',
        'displayName': '  ',
      });
      expect(usernameOnly.label, 'kofi');

      // Hidden by a block, or an older server: no name at all.
      final hidden = MatchPlayerInfo.fromJson({
        'userId': 'u4',
        'seat': 3,
        'connected': true,
        'username': null,
        'displayName': null,
        'avatarKey': null,
      });
      expect(hidden.label, isNull);
      expect(
        MatchPlayerInfo.fromJson({
          'userId': 'u5',
          'seat': 0,
          'connected': false,
        }).label,
        isNull,
      );
    });
  });

  group('MatchStatusBar', () {
    Widget bar({String? name, bool connected = true}) => MaterialApp(
      home: Scaffold(
        body: MatchStatusBar(
          leading: const Text('Game'),
          opponentConnected: connected,
          isMyTurn: false,
          finished: false,
          opponentName: name,
        ),
      ),
    );

    testWidgets('names the opponent when known', (tester) async {
      await tester.pumpWidget(bar(name: 'Ama'));
      expect(find.text("Ama's turn"), findsOneWidget);
      await tester.pumpWidget(bar(name: 'Ama', connected: false));
      expect(find.text('Ama disconnected'), findsOneWidget);
    });

    testWidgets('falls back to "Opponent"', (tester) async {
      await tester.pumpWidget(bar());
      expect(find.text("Opponent's turn"), findsOneWidget);
      await tester.pumpWidget(bar(connected: false));
      expect(find.text('Opponent disconnected'), findsOneWidget);
    });
  });

  testWidgets('a two-player score line uses the opponent\'s name', (
    tester,
  ) async {
    final match = MatchInfo(
      id: 'm1',
      gameId: 'ice_hockey',
      status: 'ACTIVE',
      stateVersion: 0,
      state: const {
        'playerOrder': ['user-1', 'user-2'],
        'attacks': [],
        'goals': [0, 0],
        'attackerUserId': 'user-1',
        'defenderUserId': 'user-2',
        'defenderHasChosen': false,
        'period': 1,
        'inOvertime': false,
        'winnerUserId': null,
        'isDraw': false,
      },
      winnerUserId: null,
      resultIsDraw: false,
      supportsResignation: true,
      supportsDraws: false,
      players: const [
        MatchPlayerInfo(
          userId: 'user-1',
          seat: 0,
          connected: true,
          username: 'me',
        ),
        MatchPlayerInfo(
          userId: 'user-2',
          seat: 1,
          connected: true,
          username: 'ama_k',
          displayName: 'Ama',
        ),
      ],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: IceHockeyScreen(
          match: match,
          currentUserId: 'user-1',
          lastRejection: null,
          onShoot: (_) async {},
          onPositionGoalie: (_) async {},
          onExit: () {},
          onResign: () async {},
        ),
      ),
    );
    expect(find.text('You 0 - 0 Ama'), findsOneWidget);
    expect(find.text("Ama's turn"), findsOneWidget);
  });

  testWidgets('a 30-character name fits a small phone at 2x text', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    const longName = 'Abibatu Mariama Kamara-Conteh';
    final match = MatchInfo(
      id: 'm3',
      gameId: 'ice_hockey',
      status: 'ACTIVE',
      stateVersion: 0,
      state: const {
        'playerOrder': ['user-1', 'user-2'],
        'attacks': [],
        'goals': [0, 0],
        'attackerUserId': 'user-1',
        'defenderUserId': 'user-2',
        'defenderHasChosen': false,
        'period': 1,
        'inOvertime': false,
        'winnerUserId': null,
        'isDraw': false,
      },
      winnerUserId: null,
      resultIsDraw: false,
      supportsResignation: true,
      supportsDraws: false,
      players: const [
        MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
        MatchPlayerInfo(
          userId: 'user-2',
          seat: 1,
          connected: false,
          username: 'abibatu',
          displayName: longName,
        ),
      ],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 568),
            textScaler: TextScaler.linear(2),
          ),
          child: IceHockeyScreen(
            match: match,
            currentUserId: 'user-1',
            lastRejection: null,
            onShoot: (_) async {},
            onPositionGoalie: (_) async {},
            onExit: () {},
            onResign: () async {},
          ),
        ),
      ),
    );
    expect(tester.takeException(), isNull);
    expect(find.text('$longName disconnected'), findsOneWidget);
  });

  testWidgets('Ludo shows each player\'s name with their colour', (
    tester,
  ) async {
    Map<String, dynamic> player(String id, int seat) => {
      'userId': id,
      'seat': seat,
      'tokens': [-1, -1, -1, -1],
      'eliminated': false,
    };
    final match = MatchInfo(
      id: 'm2',
      gameId: 'ludo',
      status: 'ACTIVE',
      stateVersion: 0,
      state: {
        'players': [
          player('user-1', 0),
          player('user-2', 1),
          player('user-3', 2),
        ],
        'currentIndex': 1,
        'phase': 'ROLL',
        'dice': null,
        'sixesInRow': 0,
        'events': const [],
        'winnerUserId': null,
        'isDraw': false,
        'currentTurnUserId': 'user-2',
        'legalTokens': const [],
      },
      winnerUserId: null,
      resultIsDraw: false,
      supportsResignation: true,
      supportsDraws: false,
      players: const [
        MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
        MatchPlayerInfo(
          userId: 'user-2',
          seat: 1,
          connected: true,
          username: 'kofi',
        ),
        // Hidden from this viewer: shown by colour only.
        MatchPlayerInfo(userId: 'user-3', seat: 2, connected: true),
      ],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: LudoScreen(
          match: match,
          currentUserId: 'user-1',
          lastRejection: null,
          onRoll: () async {},
          onMoveToken: (_) async {},
          onExit: () {},
          onResign: () async {},
        ),
      ),
    );
    expect(
      tester.widget<Text>(find.byKey(LudoKeys.prompt)).data,
      'Waiting for kofi (Green) to roll...',
    );
    expect(
      find.bySemanticsLabel('Green, kofi, 0 of 4 home, on turn'),
      findsOneWidget,
    );
    expect(find.bySemanticsLabel('Yellow, 0 of 4 home'), findsOneWidget);
    expect(find.text('kofi 0/4'), findsOneWidget);
  });

  group('PlayerAvatar', () {
    testWidgets('draws a preset as its icon, and initials otherwise', (
      tester,
    ) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Column(
            children: [
              PlayerAvatar(name: 'Ama Kamara', avatarKey: 'rocket'),
              PlayerAvatar(name: 'Ama Kamara'),
              PlayerAvatar(name: 'Kofi', avatarKey: 'not-a-preset'),
            ],
          ),
        ),
      );
      expect(find.byIcon(avatarPresetFor('rocket')!.icon), findsOneWidget);
      expect(find.text('AK'), findsOneWidget);
      expect(find.text('K'), findsOneWidget);
    });

    test('every preset key is distinct and resolvable', () {
      final keys = avatarPresets.map((p) => p.key).toSet();
      expect(keys.length, avatarPresets.length);
      expect(keys, {
        'star',
        'bolt',
        'rocket',
        'crown',
        'football',
        'fire',
        'diamond',
        'leaf',
        'moon',
        'sun',
        'music',
        'controller',
      });
      expect(avatarPresetFor(null), isNull);
    });
  });

  test(
    'each game has its own catalog icon, and unknown games a generic one',
    () {
      const games = [
        'tic_tac_toe',
        'checkers',
        'dice',
        'penalty_shootout',
        'ice_hockey',
        'find_the_marble',
        'ludo',
      ];
      final icons = games.map(gameIconFor).toSet();
      expect(icons.length, games.length);
      expect(icons, isNot(contains(gameIconFor('something_new'))));
    },
  );

  group('match history', () {
    MatchHistoryController controller(FakeSocialRepository social) =>
        MatchHistoryController(
          social,
          FakeGamesRepository(),
          myUserId: myId,
          pageSize: 20,
        );

    test('uses names from the match itself, with no extra lookup', () async {
      final social = FakeSocialRepository()
        ..pages = [
          MatchHistoryPage(
            items: [
              MatchHistoryEntry(
                id: 'h1',
                gameId: 'tic_tac_toe',
                status: 'COMPLETED',
                winnerUserId: myId,
                resultIsDraw: false,
                terminationReason: null,
                playerUserIds: const [myId, opponentId],
                playerLabels: const {myId: 'Me', opponentId: 'Ama Kamara'},
                createdAt: DateTime.utc(2026, 11, 1),
                completedAt: null,
              ),
            ],
            nextCursor: null,
          ),
        ];
      final c = controller(social);
      addTearDown(c.dispose);
      await c.load();

      final item = (c.state as MatchHistoryLoaded).items.single;
      expect(item.opponentLabel, 'Ama Kamara');
      expect(item.opponentUserId, opponentId);
      expect(social.summaryRequests, isEmpty);
    });

    test('names every opponent of a multi-player match', () async {
      final social = FakeSocialRepository()
        ..pages = [
          MatchHistoryPage(
            items: [
              MatchHistoryEntry(
                id: 'h2',
                gameId: 'ludo',
                status: 'COMPLETED',
                winnerUserId: opponentId,
                resultIsDraw: false,
                terminationReason: null,
                playerUserIds: const [myId, opponentId, otherOpponentId],
                playerLabels: const {
                  opponentId: 'Ama',
                  otherOpponentId: 'Kofi',
                },
                createdAt: DateTime.utc(2026, 11, 1),
                completedAt: null,
              ),
            ],
            nextCursor: null,
          ),
        ];
      final c = controller(social);
      addTearDown(c.dispose);
      await c.load();

      final item = (c.state as MatchHistoryLoaded).items.single;
      expect(item.opponentLabel, 'Ama, Kofi');
      expect(item.opponentUserId, isNull);
    });

    test('parses player names from the match list response', () {
      final entry = MatchHistoryEntry.fromJson({
        'id': 'h3',
        'gameId': 'dice',
        'status': 'COMPLETED',
        'winnerUserId': null,
        'resultIsDraw': true,
        'terminationReason': null,
        'createdAt': '2026-11-01T00:00:00.000Z',
        'completedAt': null,
        'players': [
          {
            'userId': myId,
            'seat': 0,
            'connected': true,
            'username': 'me',
            'displayName': null,
          },
          {
            'userId': opponentId,
            'seat': 1,
            'connected': true,
            'username': 'ama_k',
            'displayName': 'Ama',
          },
          {
            'userId': otherOpponentId,
            'seat': 2,
            'connected': true,
            'username': null,
            'displayName': null,
          },
        ],
      });
      expect(entry.playerLabels, {myId: 'me', opponentId: 'Ama'});
    });
  });
}
