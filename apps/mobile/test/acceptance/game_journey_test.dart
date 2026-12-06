// Game & Device Acceptance: the main game journey, through the real screens
// and controllers (only the repositories and the socket are fakes).
//
// catalog -> game lobby -> find an opponent -> the match opens on the right
// game screen; the match screen picks the screen for every game, sends a staked
// match to stake confirmation first, and re-renders when the server pushes a
// new state. The catalog and lobby are also laid out on every target device.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:playle_mobile/core/auth/auth_controller.dart';
import 'package:playle_mobile/core/challenges/challenges_controller.dart';
import 'package:playle_mobile/core/chat/quick_chat_controller.dart';
import 'package:playle_mobile/core/chat/quick_chat_widgets.dart';
import 'package:playle_mobile/core/disputes/disputes_controller.dart';
import 'package:playle_mobile/core/games/game_models.dart';
import 'package:playle_mobile/core/games/games_controller.dart';
import 'package:playle_mobile/core/match/match_controller.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match/widgets/match_status_bar.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/core/matchmaking/matchmaking_controller.dart';
import 'package:playle_mobile/core/matchmaking/matchmaking_repository.dart';
import 'package:playle_mobile/core/wallet/wallet_controller.dart';
import 'package:playle_mobile/features/checkers/checkers_screen.dart';
import 'package:playle_mobile/features/dice/dice_screen.dart';
import 'package:playle_mobile/features/games/game_lobby_screen.dart';
import 'package:playle_mobile/features/games/games_catalog_screen.dart';
import 'package:playle_mobile/features/games/match_screen.dart';
import 'package:playle_mobile/features/games/stake_confirm_screen.dart';
import 'package:playle_mobile/features/find_the_marble/marble_screen.dart';
import 'package:playle_mobile/features/ice_hockey/ice_hockey_screen.dart';
import 'package:playle_mobile/features/ludo/ludo_screen.dart';
import 'package:playle_mobile/features/penalty_shootout/penalty_screen.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_board.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_screen.dart';

import '../core/auth/fake_auth_repository.dart';
import '../core/challenges/fake_challenges_repository.dart';
import '../core/chat/fake_quick_chat_repository.dart';
import '../core/disputes/fake_disputes_repository.dart';
import '../core/games/fake_games_repository.dart';
import '../core/match/fake_match_repository.dart';
import '../core/matchmaking/fake_matchmaking_repository.dart';
import '../core/social/fake_realtime.dart';
import '../core/wallet/fake_wallet_repository.dart';

const _games = [
  GameInfo(
    id: 'tic_tac_toe',
    displayName: 'Tic-Tac-Toe',
    description: 'Classic 3x3 grid - three in a row wins.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'checkers',
    displayName: 'Checkers',
    description: 'Jump and capture on an 8x8 board.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'dice',
    displayName: 'Dice',
    description: 'Best of three rounds.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'penalty_shootout',
    displayName: 'Penalty Shootout',
    description: 'Five kicks each, then sudden death.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'ice_hockey',
    displayName: 'Ice Hockey',
    description: 'Three periods of attack and defence.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'find_the_marble',
    displayName: 'Find the Marble',
    description: 'Hide it under a cup, find theirs.',
    minPlayers: 2,
    maxPlayers: 2,
  ),
  GameInfo(
    id: 'ludo',
    displayName: 'Ludo',
    description: 'Race four tokens home.',
    minPlayers: 2,
    maxPlayers: 4,
  ),
];

Map<String, dynamic> _stateFor(String gameId) => switch (gameId) {
  'tic_tac_toe' => {
    'board': List<String?>.filled(9, null),
    'playerOrder': ['user-1', 'user-2'],
    'moveCount': 0,
  },
  'checkers' => {
    'board': List.generate(
      8,
      (_) => List<Map<String, dynamic>?>.filled(8, null),
    )..[2][1] = {'owner': 'user-1', 'king': false},
    'playerOrder': ['user-1', 'user-2'],
    'currentTurn': 'user-1',
    'mustContinueFrom': null,
    'movesSinceProgress': 0,
  },
  'dice' => {
    'playerOrder': ['user-1', 'user-2'],
    'currentTurn': 'user-1',
    'round': 1,
    'roundWins': [0, 0],
    'consecutiveTies': 0,
    'pendingRoll': null,
    'attempts': const [],
    'winnerUserId': null,
    'isDraw': false,
  },
  'penalty_shootout' => {
    'playerOrder': ['user-1', 'user-2'],
    'kicks': const [],
    'goals': [0, 0],
    'kickerUserId': 'user-1',
    'keeperUserId': 'user-2',
    'keeperHasChosen': false,
    'winnerUserId': null,
    'isDraw': false,
  },
  'ice_hockey' => {
    'playerOrder': ['user-1', 'user-2'],
    'attacks': const [],
    'goals': [0, 0],
    'attackerUserId': 'user-1',
    'defenderUserId': 'user-2',
    'defenderHasChosen': false,
    'period': 1,
    'inOvertime': false,
    'winnerUserId': null,
    'isDraw': false,
  },
  'find_the_marble' => {
    'playerOrder': ['user-1', 'user-2'],
    'rounds': const [],
    'points': [0, 0],
    'seekerUserId': 'user-1',
    'hiderUserId': 'user-2',
    'hiderHasChosen': false,
    'roundNumber': 1,
    'inSuddenDeath': false,
    'winnerUserId': null,
    'isDraw': false,
  },
  'ludo' => {
    'players': [
      {
        'userId': 'user-1',
        'seat': 0,
        'tokens': [-1, -1, -1, -1],
        'eliminated': false,
      },
      {
        'userId': 'user-2',
        'seat': 2,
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
    'currentTurnUserId': 'user-1',
    'legalTokens': const [],
  },
  _ => const {},
};

MatchInfo _match(
  String gameId, {
  String status = 'ACTIVE',
  int version = 0,
  DateTime? turnDeadlineAt,
}) => MatchInfo(
  id: 'match-1',
  gameId: gameId,
  status: status,
  stateVersion: version,
  state: _stateFor(gameId),
  winnerUserId: null,
  resultIsDraw: false,
  turnDeadlineAt: turnDeadlineAt,
  supportsResignation: true,
  supportsDraws: gameId != 'dice',
  players: const [
    MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
    MatchPlayerInfo(userId: 'user-2', seat: 1, connected: true),
  ],
);

class _World {
  _World() {
    gamesRepo.gamesToReturn = List.of(_games);
    authRepo.sessionToRestore = testUser;
  }

  final authRepo = FakeAuthRepository();
  final gamesRepo = FakeGamesRepository();
  final matchmakingRepo = FakeMatchmakingRepository();
  final challengesRepo = FakeChallengesRepository();
  final matchRepo = FakeMatchRepository();
  final socket = FakeWebSocketClient();

  /// Phase 14.6: when set, the match screen gets quick chat, as in the app.
  FakeQuickChatRepository? quickChatRepo;

  late final auth = AuthController(authRepo);
  late final games = GamesController(gamesRepo);
  late final realtime = FakeRealtime(socket);
  late final matchmaking = MatchmakingController(
    matchmakingRepo,
    socket,
    realtime,
  );
  late final challenges = ChallengesController(
    challengesRepo,
    socket,
    realtime,
  );
  late final wallet = WalletController(FakeWalletRepository());
  late final disputes = DisputesController(FakeDisputesRepository());

  MatchController newMatchController() =>
      MatchController(matchRepo, socket, realtime);

  /// The game routes exactly as `app_router.dart` wires them.
  GoRouter router({String initial = '/games'}) => GoRouter(
    initialLocation: initial,
    routes: [
      GoRoute(
        path: '/account',
        builder: (context, state) => const Scaffold(body: Text('Account home')),
      ),
      GoRoute(
        path: '/games',
        builder: (context, state) => GamesCatalogScreen(gamesController: games),
      ),
      GoRoute(
        path: '/games/:gameId',
        builder: (context, state) => GameLobbyScreen(
          gameId: state.pathParameters['gameId']!,
          gameDisplayName:
              state.uri.queryParameters['name'] ??
              state.pathParameters['gameId']!,
          // As the app router: the catalog passes the game's player range.
          minPlayers: int.tryParse(state.uri.queryParameters['min'] ?? '') ?? 2,
          maxPlayers: int.tryParse(state.uri.queryParameters['max'] ?? '') ?? 2,
          authController: auth,
          matchmakingController: matchmaking,
          challengesController: challenges,
        ),
      ),
      GoRoute(
        path: '/matches/:matchId',
        builder: (context, state) => MatchScreen(
          matchId: state.pathParameters['matchId']!,
          authController: auth,
          matchController: newMatchController(),
          walletController: wallet,
          disputesController: disputes,
          createQuickChat: quickChatRepo == null
              ? null
              : (matchId, myUserId) => QuickChatController(
                  repository: quickChatRepo!,
                  webSocketClient: socket,
                  matchId: matchId,
                  myUserId: myUserId,
                ),
        ),
      ),
    ],
  );
}

Future<void> _launch(
  WidgetTester tester,
  _World world, {
  String initial = '/games',
  Size size = const Size(390, 844),
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await world.auth.bootstrap();
  await tester.pumpWidget(
    MaterialApp.router(
      routerConfig: world.router(initial: initial),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  for (final game in _games) {
    testWidgets(
      'catalog -> ${game.displayName} lobby -> find opponent -> the match opens on the ${game.displayName} screen',
      (tester) async {
        final world = _World()
          ..matchmakingRepo.joinResult = const MatchmakingJoinResult(
            status: 'MATCHED',
            matchId: 'match-1',
          )
          ..matchRepo.matchToReturn = _match(game.id);
        await _launch(tester, world);

        // The catalog builds lazily: scroll each card into view.
        for (final listed in _games) {
          await tester.scrollUntilVisible(
            find.text(listed.displayName),
            100,
            scrollable: find.byType(Scrollable).first,
          );
          expect(find.text(listed.displayName), findsOneWidget);
        }
        await tester.scrollUntilVisible(
          find.text(game.displayName),
          -100,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.tap(find.text(game.displayName));
        await tester.pumpAndSettle();

        expect(find.byType(GameLobbyScreen), findsOneWidget);
        await tester.ensureVisible(find.text('Find Opponent'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Find Opponent'));
        await tester.pumpAndSettle();

        expect(find.byType(MatchScreen), findsOneWidget);
        final expected = switch (game.id) {
          'tic_tac_toe' => TicTacToeScreen,
          'checkers' => CheckersScreen,
          'dice' => DiceScreen,
          'penalty_shootout' => PenaltyShootoutScreen,
          'ice_hockey' => IceHockeyScreen,
          'find_the_marble' => FindTheMarbleScreen,
          _ => LudoScreen,
        };
        expect(find.byType(expected), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  for (final players in const [2, 3, 4]) {
    testWidgets(
      'Ludo lobby: choosing $players players sends that count to matchmaking',
      (tester) async {
        final world = _World();
        await _launch(tester, world);
        await tester.scrollUntilVisible(
          find.text('Ludo'),
          100,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.tap(find.text('Ludo'));
        await tester.pumpAndSettle();

        // Two players is the default choice.
        expect(find.byKey(LobbyKeys.playerCount(2)), findsOneWidget);
        expect(find.byKey(LobbyKeys.playerCount(4)), findsOneWidget);
        await tester.tap(find.byKey(LobbyKeys.playerCount(players)));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('Find Opponent'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Find Opponent'));
        // Searching shows a spinner: pump frames, do not settle.
        await tester.pump();
        await tester.pump();

        expect(world.matchmakingRepo.joinCalls, 1);
        expect(world.matchmakingRepo.lastPlayerCount, players);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('a two-player-only game shows no player-count choice', (
    tester,
  ) async {
    final world = _World();
    await _launch(tester, world);
    await tester.tap(find.text('Tic-Tac-Toe'));
    await tester.pumpAndSettle();
    expect(find.byKey(LobbyKeys.playerCount(2)), findsNothing);
    await tester.tap(find.text('Find Opponent'));
    // Searching shows a spinner: pump frames, do not settle.
    await tester.pump();
    await tester.pump();
    expect(world.matchmakingRepo.joinCalls, 1);
    expect(world.matchmakingRepo.lastPlayerCount, isNull);
  });

  testWidgets(
    'a staked match waiting for stakes opens stake confirmation first',
    (tester) async {
      final world = _World()
        ..matchRepo.matchToReturn = _match('checkers', status: 'WAITING')
        ..matchRepo.financialToReturn = MatchFinancialInfo(
          stake: buildTestStake(status: 'PENDING'),
          settlement: null,
        );
      await _launch(tester, world, initial: '/matches/match-1');

      expect(find.byType(StakeConfirmScreen), findsOneWidget);
      expect(find.byType(CheckersScreen), findsNothing);
    },
  );

  testWidgets('an unknown game says so instead of failing', (tester) async {
    final world = _World()..matchRepo.matchToReturn = _match('chess');
    await _launch(tester, world, initial: '/matches/match-1');

    expect(find.text('Unsupported game: chess'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  // Phase 14.6 (ADR-036): MatchScreen supplies quick chat to every game
  // screen through the shared status bar - no game screen knows about it.
  for (final game in _games) {
    testWidgets('${game.displayName}: quick chat sends and shows messages', (
      tester,
    ) async {
      final chat = FakeQuickChatRepository();
      final world = _World()
        ..matchRepo.matchToReturn = _match(game.id)
        ..quickChatRepo = chat;
      await _launch(tester, world, initial: '/matches/match-1');
      expect(find.byKey(QuickChatKeys.button), findsOneWidget);

      world.socket.pushEvent(
        quickChatEvent,
        quickChatMessageJson(id: 'in-${game.id}'),
      );
      await tester.pump();
      expect(find.byKey(QuickChatKeys.bubble), findsOneWidget);

      await tester.tap(find.byKey(QuickChatKeys.button));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(QuickChatKeys.entry('good_luck')));
      await tester.pumpAndSettle();
      expect(chat.sends.single.matchId, 'match-1');
      expect(chat.sends.single.messageId, 'good_luck');
      expect(tester.takeException(), isNull);
      await tester.pump(QuickChatBubbleLayer.showFor);
      await tester.pumpAndSettle();
    });
  }

  // Review M1: on every game's real screen, at narrow widths, a long incoming
  // message's bubble stays in the app bar - clear of the status bar (turn,
  // countdown, chat button) and of the close button.
  for (final width in const [320.0, 360.0]) {
    for (final game in _games) {
      testWidgets(
        '${game.displayName} at ${width.toInt()} px: the chat bubble never covers the status bar',
        (tester) async {
          final world = _World()
            ..matchRepo.matchToReturn = _match(
              game.id,
              turnDeadlineAt: DateTime.now().add(const Duration(minutes: 2)),
            )
            ..quickChatRepo = FakeQuickChatRepository();
          await _launch(
            tester,
            world,
            initial: '/matches/match-1',
            size: Size(width, 640),
          );
          final statusBar = tester.getRect(find.byType(MatchStatusBar));
          final close = tester.getRect(
            find.descendant(
              of: find.byType(AppBar),
              matching: find.byType(IconButton),
            ),
          );

          world.socket.pushEvent(
            quickChatEvent,
            quickChatMessageJson(
              id: 'long-${game.id}',
              text: "It's not over yet! I'm on a roll! Watch this!",
            ),
          );
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 250));
          expect(tester.takeException(), isNull);

          final bubble = tester.getRect(find.byKey(QuickChatKeys.bubble));
          expect(bubble.overlaps(statusBar), isFalse, reason: '$bubble');
          expect(bubble.overlaps(close), isFalse, reason: '$bubble');
          expect(bubble.right, lessThanOrEqualTo(width));
          expect(tester.getRect(find.byType(MatchStatusBar)), statusBar);

          await tester.pump(QuickChatBubbleLayer.showFor);
          await tester.pumpAndSettle();
          expect(find.byKey(QuickChatKeys.bubble), findsNothing);
        },
      );
    }
  }

  testWidgets('quick chat is not offered once the match is over', (
    tester,
  ) async {
    final world = _World()
      ..matchRepo.matchToReturn = _match('tic_tac_toe', status: 'COMPLETED')
      ..quickChatRepo = (FakeQuickChatRepository()..canChat = false);
    await _launch(tester, world, initial: '/matches/match-1');
    expect(find.byKey(QuickChatKeys.button), findsNothing);
  });

  testWidgets('a move by the opponent pushed by the server is shown', (
    tester,
  ) async {
    final world = _World()..matchRepo.matchToReturn = _match('tic_tac_toe');
    await _launch(tester, world, initial: '/matches/match-1');
    expect(find.text('O'), findsNothing);

    world.matchRepo.matchToReturn = MatchInfo(
      id: 'match-1',
      gameId: 'tic_tac_toe',
      status: 'ACTIVE',
      stateVersion: 2,
      state: {
        'board': ['X', null, null, null, 'O', null, null, null, null],
        'playerOrder': ['user-1', 'user-2'],
        'moveCount': 2,
      },
      winnerUserId: null,
      resultIsDraw: false,
      supportsResignation: true,
      supportsDraws: true,
      players: const [
        MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
        MatchPlayerInfo(userId: 'user-2', seat: 1, connected: true),
      ],
    );
    // A push for another match is ignored.
    world.socket.pushEvent('match:state', {'matchId': 'match-other'});
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(TicTacToeBoard),
        matching: find.byIcon(Icons.circle_outlined),
      ),
      findsNothing,
    );

    world.socket.pushEvent('match:state', {'matchId': 'match-1'});
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(TicTacToeBoard),
        matching: find.byIcon(Icons.circle_outlined),
      ),
      findsWidgets,
    );
  });

  testWidgets('a move made on the screen is sent to the server', (
    tester,
  ) async {
    final world = _World()..matchRepo.matchToReturn = _match('tic_tac_toe');
    await _launch(tester, world, initial: '/matches/match-1');

    final cells = find.descendant(
      of: find.byType(TicTacToeBoard),
      matching: find.byType(InkWell),
    );
    await tester.tap(cells.at(0));
    await tester.pumpAndSettle();

    expect(world.matchRepo.submittedPayloads, [
      {'cell': 0},
    ]);
  });

  const devices = {
    'small phone 320x568': Size(320, 568),
    'standard phone 390x844': Size(390, 844),
    'phone landscape 844x390': Size(844, 390),
    'tablet portrait 768x1024': Size(768, 1024),
  };
  for (final MapEntry(key: name, value: size) in devices.entries) {
    for (final textScale in const [1.0, 2.0]) {
      testWidgets('stake confirmation lays out on $name @${textScale}x', (
        tester,
      ) async {
        final world = _World()
          ..matchRepo.matchToReturn = _match('checkers', status: 'WAITING')
          ..matchRepo.financialToReturn = MatchFinancialInfo(
            stake: buildTestStake(
              status: 'PENDING',
              stakeAmountMinor: '100000000',
              poolAmountMinor: '200000000',
            ),
            settlement: null,
          );
        await _launch(
          tester,
          world,
          initial: '/matches/match-1',
          size: size,
          textScale: textScale,
        );
        expect(find.byType(StakeConfirmScreen), findsOneWidget);
        expect(tester.takeException(), isNull);
      });

      testWidgets('catalog cards lay out on $name @${textScale}x', (
        tester,
      ) async {
        final world = _World();
        await _launch(tester, world, size: size, textScale: textScale);
        expect(tester.takeException(), isNull);
        for (final game in _games) {
          final name = find.text(game.displayName);
          // The catalog builds lazily: at large text a later card is not
          // built until scrolled to.
          await tester.scrollUntilVisible(
            name,
            100,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.ensureVisible(name);
          await tester.pumpAndSettle();
          expect(name.hitTestable(), findsOneWidget);
        }
      });
    }

    testWidgets('catalog and lobby lay out on $name', (tester) async {
      final world = _World();
      await _launch(tester, world, size: size);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('Checkers'));
      await tester.pumpAndSettle();
      expect(find.byType(GameLobbyScreen), findsOneWidget);
      expect(tester.takeException(), isNull);
      final find0 = find.text('Find Opponent');
      await tester.ensureVisible(find0);
      expect(find0.hitTestable(), findsOneWidget);
    });
  }
}
