import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_state.dart';
import '../../core/chat/quick_chat_controller.dart';
import '../../core/chat/quick_chat_scope.dart';
import '../../core/chat/quick_chat_widgets.dart';
import '../../core/disputes/disputes_controller.dart';
import '../../core/match/match_controller.dart';
import '../../core/match/match_models.dart';
import '../../core/match/match_state.dart';
import '../../core/match/widgets/match_report_scope.dart';
import '../../core/reports/report_repository.dart';
import '../../core/wallet/wallet_controller.dart';
import '../../core/widgets/error_retry_view.dart';
import '../../core/widgets/loading_view.dart';
import '../checkers/checkers_screen.dart';
import '../dice/dice_screen.dart';
import '../find_the_marble/marble_screen.dart';
import '../ludo/ludo_screen.dart';
import '../ice_hockey/ice_hockey_screen.dart';
import '../penalty_shootout/penalty_screen.dart';
import '../tic_tac_toe/tic_tac_toe_screen.dart';
import 'stake_confirm_screen.dart';

/// Generic match entry point: loads the authoritative match, then hands
/// rendering off to the game-specific screen for `match.gameId` — the
/// only place that dispatch happens. Adding a future game means adding
/// one more case here, never touching the generic match/matchmaking/
/// challenge layer (see docs/decisions/ADR-015-game-module-architecture.md).
class MatchScreen extends StatefulWidget {
  const MatchScreen({
    super.key,
    required this.matchId,
    required this.authController,
    required this.matchController,
    required this.walletController,
    required this.disputesController,
    this.reportRepository,
    this.createQuickChat,
  });

  final String matchId;
  final AuthController authController;
  final MatchController matchController;
  final WalletController walletController;
  final DisputesController disputesController;

  /// Phase 14.5 (ADR-035): when given, every game screen gets a "report a
  /// player" button in its status bar (see [MatchReportScope]).
  final ReportRepository? reportRepository;

  /// Phase 14.6 (ADR-036): when given, builds this match's quick chat, which
  /// every game screen then offers in its status bar (see [QuickChatScope]).
  final QuickChatController Function(String matchId, String myUserId)?
  createQuickChat;

  @override
  State<MatchScreen> createState() => _MatchScreenState();
}

class _MatchScreenState extends State<MatchScreen> {
  QuickChatController? _quickChat;

  @override
  void initState() {
    super.initState();
    widget.matchController.loadMatch(widget.matchId);
    final auth = widget.authController.state;
    final create = widget.createQuickChat;
    if (create != null && auth is AuthAuthenticated) {
      _quickChat = create(widget.matchId, auth.user.id)..start();
    }
  }

  /// Dice has a single command: ask the server to roll. The payload
  /// carries no dice values - the server alone generates them (ADR-025).
  Future<void> _rollDice() {
    return widget.matchController.submitMove(const {'action': 'roll'});
  }

  /// Wraps [screen] so its status bar can offer "report a player" for the
  /// other players in [match] (never the viewer), and quick chat (Phase
  /// 14.6). No repository, no report scope; no chat controller, no chat.
  Widget _withReportScope(MatchInfo match, String myUserId, Widget screen) {
    final repository = widget.reportRepository;
    if (repository == null) return _withQuickChat(match, screen);
    return _withQuickChat(
      match,
      _reportScope(match, myUserId, repository, screen),
    );
  }

  Widget _reportScope(
    MatchInfo match,
    String myUserId,
    ReportRepository repository,
    Widget screen,
  ) {
    return MatchReportScope(
      matchId: match.id,
      repository: repository,
      players: [
        for (final p in match.players)
          if (p.userId != myUserId)
            ReportablePlayer(userId: p.userId, label: p.label ?? 'A player'),
      ],
      child: screen,
    );
  }

  /// Wraps [screen] in this match's quick chat: the status-bar button (via
  /// [QuickChatScope]) and the passing bubble for incoming messages.
  Widget _withQuickChat(MatchInfo match, Widget screen) {
    final chat = _quickChat;
    if (chat == null) return screen;
    return QuickChatScope(
      controller: chat,
      matchActive: match.status == 'ACTIVE',
      names: {
        for (final p in match.players)
          if (p.label != null) p.userId: p.label!,
      },
      child: QuickChatBubbleLayer(child: screen),
    );
  }

  @override
  void dispose() {
    _quickChat?.dispose();
    widget.matchController.leaveRealtimeRoom();
    widget.matchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final authState = widget.authController.state;
    final currentUserId = authState is AuthAuthenticated
        ? authState.user.id
        : null;

    return ListenableBuilder(
      listenable: widget.matchController,
      builder: (context, _) {
        final state = widget.matchController.state;

        return switch (state) {
          MatchViewLoading() => const Scaffold(body: LoadingView()),
          MatchViewError(message: final message) => Scaffold(
            appBar: AppBar(),
            body: ErrorRetryView(
              message: message,
              onRetry: () => widget.matchController.loadMatch(widget.matchId),
            ),
          ),
          MatchViewLoaded(
            match: final match,
            lastRejection: final rejection,
            financial: final financial,
          ) =>
            currentUserId == null
                ? const Scaffold(body: Center(child: Text('Not signed in.')))
                : _withReportScope(
                    match,
                    currentUserId,
                    (match.status == 'WAITING' && financial.isFinanciallyBacked)
                        ? StakeConfirmScreen(
                            match: match,
                            stake: financial.stake!,
                            currentUserId: currentUserId,
                            walletController: widget.walletController,
                            onConfirm: widget.matchController.confirmStake,
                            onExit: () => context.go('/account'),
                          )
                        : switch (match.gameId) {
                            'tic_tac_toe' => TicTacToeScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              onMove: (cell) => widget.matchController
                                  .submitMove({'cell': cell}),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onOfferDraw: widget.matchController.offerDraw,
                              onAcceptDraw: widget.matchController.acceptDraw,
                              onRejectDraw: widget.matchController.rejectDraw,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'checkers' => CheckersScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              onMove: (from, to) =>
                                  widget.matchController.submitMove({
                                    'from': {'row': from.row, 'col': from.col},
                                    'to': {'row': to.row, 'col': to.col},
                                  }),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onOfferDraw: widget.matchController.offerDraw,
                              onAcceptDraw: widget.matchController.acceptDraw,
                              onRejectDraw: widget.matchController.rejectDraw,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'dice' => DiceScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              onRoll: _rollDice,
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'penalty_shootout' => PenaltyShootoutScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              // Only the direction: the server knows each player's
                              // role and keeps the goalkeeper's choice hidden.
                              onChoose: (direction) => widget.matchController
                                  .submitMove({'direction': direction}),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'ice_hockey' => IceHockeyScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              // The server knows each player's role and keeps the
                              // defender's goalie position hidden (ADR-028).
                              onShoot: (lane) => widget.matchController
                                  .submitMove({'lane': lane}),
                              onPositionGoalie: (position) => widget
                                  .matchController
                                  .submitMove({'goalie': position}),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'find_the_marble' => FindTheMarbleScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              // The server knows each player's role and keeps the
                              // hider's cup hidden from the seeker (ADR-029).
                              onHide: (cup) => widget.matchController
                                  .submitMove({'hide': cup}),
                              onGuess: (cup) => widget.matchController
                                  .submitMove({'guess': cup}),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            'ludo' => LudoScreen(
                              match: match,
                              currentUserId: currentUserId,
                              lastRejection: rejection,
                              financial: financial,
                              // The server rolls the die and moves the token
                              // (ADR-030); the app only asks.
                              onRoll: () => widget.matchController.submitMove({
                                'action': 'roll',
                              }),
                              onMoveToken: (token) =>
                                  widget.matchController.submitMove({
                                    'action': 'move',
                                    'token': token,
                                  }),
                              onExit: () => context.go('/account'),
                              onResign: widget.matchController.resign,
                              onDispute: (reason) async {
                                await widget.disputesController.create(
                                  match.id,
                                  reason,
                                );
                              },
                            ),
                            _ => Scaffold(
                              appBar: AppBar(),
                              body: Center(
                                child: Text(
                                  'Unsupported game: ${match.gameId}',
                                ),
                              ),
                            ),
                          },
                  ),
        };
      },
    );
  }
}
