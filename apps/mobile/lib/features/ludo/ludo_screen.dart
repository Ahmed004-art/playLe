import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/match/match_models.dart';
import '../../core/match/widgets/board_match_layout.dart';
import '../../core/match/widgets/financial_result_banner.dart';
import '../../core/match/widgets/match_action_bar.dart';
import '../../core/match/widgets/match_result_banner.dart';
import '../../core/match/widgets/match_stake_status_bar.dart';
import '../../core/match/widgets/match_status_bar.dart';
import '../../core/match_stakes/match_stake_models.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import 'ludo_models.dart';

/// Stable keys for tests and other code.
abstract final class LudoKeys {
  static const Key roll = ValueKey('ludo-roll');
  static const Key prompt = ValueKey('ludo-prompt');
  static const Key die = ValueKey('ludo-die');
  static const Key events = ValueKey('ludo-events');
  static const Key board = ValueKey('ludo-board');
  static Key token(String userId, int token) =>
      ValueKey('ludo-token-$userId-$token');
  static Key choice(int token) => ValueKey('ludo-choice-$token');
  static Key player(String userId) => ValueKey('ludo-player-$userId');
}

/// The Ludo experience (ADR-030) for 2-4 players: the board, every player's
/// colour, tokens home and whether they are still in, whose turn it is, the
/// die, and recent events. Purely a renderer of the server's view: Roll and
/// a token choice only *send* a command - the server rolls and moves.
class LudoScreen extends StatefulWidget {
  const LudoScreen({
    super.key,
    required this.match,
    required this.currentUserId,
    required this.lastRejection,
    required this.onRoll,
    required this.onMoveToken,
    required this.onExit,
    required this.onResign,
    this.financial = const MatchFinancialInfo.empty(),
    this.onDispute,
  });

  final MatchInfo match;
  final String currentUserId;
  final String? lastRejection;
  final Future<void> Function() onRoll;
  final Future<void> Function(int token) onMoveToken;
  final VoidCallback onExit;
  final Future<void> Function() onResign;
  final MatchFinancialInfo financial;
  final Future<void> Function(String reason)? onDispute;

  @override
  State<LudoScreen> createState() => _LudoScreenState();
}

class _LudoScreenState extends State<LudoScreen> {
  bool _submitting = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _submitting = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _handleResign() async {
    final confirmed = await showResignConfirmationDialog(context);
    if (!confirmed || !mounted) return;
    await _run(widget.onResign);
  }

  @override
  Widget build(BuildContext context) {
    final match = widget.match;
    final me = widget.currentUserId;
    final view = LudoView.fromJson(match.state);
    // Player names the server gave this viewer (ADR-031); colours otherwise.
    final names = <String, String>{
      for (final p in match.players) p.userId: ?p.label,
    };
    final finished = match.isFinished;
    final mine = view.player(me);
    final iAmOut = mine?.eliminated ?? false;
    final isMyTurn = !finished && view.currentTurnUserId == me;
    final canRoll = isMyTurn && view.phase == 'ROLL' && !_submitting;
    final choosing = isMyTurn && view.phase == 'MOVE' && !_submitting;
    final othersConnected = match.players
        .where((p) => p.userId != me)
        .every((p) => p.connected);
    final textTheme = Theme.of(context).textTheme;

    void move(int token) {
      HapticFeedback.selectionClick();
      _run(() => widget.onMoveToken(token));
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Ludo'),
        leading: IconButton(
          icon: const Icon(Icons.close),
          tooltip: 'Leave match',
          onPressed: widget.onExit,
        ),
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: BoardMatchLayout(
            header: [
              MatchStatusBar(
                leading: const Icon(
                  Icons.casino_outlined,
                  size: 18,
                  semanticLabel: 'Ludo',
                ),
                opponentConnected: othersConnected,
                isMyTurn: isMyTurn,
                finished: finished,
                turnDeadlineAt: match.turnDeadlineAt,
              ),
              if (widget.financial.isFinanciallyBacked) ...[
                const SizedBox(height: AppSpacing.sm),
                MatchStakeStatusBar(stake: widget.financial.stake!),
              ],
              if (!finished && !iAmOut)
                MatchActionBar(
                  supportsResignation: match.supportsResignation,
                  supportsDraws: match.supportsDraws,
                  busy: _submitting,
                  onResign: _handleResign,
                  onOfferDraw: () {},
                ),
              const SizedBox(height: AppSpacing.sm),
              _Players(view: view, me: me, names: names, finished: finished),
            ],
            board: _Board(
              key: LudoKeys.board,
              view: view,
              me: me,
              movable: choosing ? view.legalTokens.toSet() : const {},
              onMoveToken: move,
            ),
            footer: [
              const SizedBox(height: AppSpacing.sm),
              if (!finished) ...[
                Text(
                  _prompt(view, me, names, isMyTurn, iAmOut),
                  key: LudoKeys.prompt,
                  textAlign: TextAlign.center,
                  style: textTheme.titleMedium,
                ),
                const SizedBox(height: AppSpacing.sm),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    _Die(value: view.dice ?? view.lastRoll),
                    const SizedBox(width: AppSpacing.md),
                    Flexible(
                      child: FilledButton.icon(
                        key: LudoKeys.roll,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 48),
                        ),
                        icon: const Icon(Icons.casino),
                        label: const Text('Roll'),
                        onPressed: canRoll
                            ? () {
                                HapticFeedback.selectionClick();
                                _run(widget.onRoll);
                              }
                            : null,
                      ),
                    ),
                  ],
                ),
                if (choosing && mine != null) ...[
                  const SizedBox(height: AppSpacing.sm),
                  Wrap(
                    alignment: WrapAlignment.center,
                    spacing: AppSpacing.sm,
                    runSpacing: AppSpacing.sm,
                    children: [
                      for (final t in view.legalTokens)
                        OutlinedButton(
                          key: LudoKeys.choice(t),
                          style: OutlinedButton.styleFrom(
                            minimumSize: const Size(48, 48),
                          ),
                          onPressed: () => move(t),
                          child: Text(
                            'Token ${t + 1}: ${ludoPlaceName(mine.tokens[t])}',
                          ),
                        ),
                    ],
                  ),
                ],
              ],
              const SizedBox(height: AppSpacing.sm),
              _Events(view: view, me: me, names: names),
              if (widget.lastRejection != null)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.sm),
                  child: Text(
                    widget.lastRejection!,
                    style: const TextStyle(color: AppColors.error),
                    textAlign: TextAlign.center,
                  ),
                ),
              if (finished) ...[
                const SizedBox(height: AppSpacing.sm),
                if (_outcomeNote(match, view, me, names) case final note?)
                  Padding(
                    padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                    child: Text(
                      note,
                      textAlign: TextAlign.center,
                      style: textTheme.bodyMedium?.copyWith(
                        color: AppColors.onSurfaceMuted,
                      ),
                    ),
                  ),
                widget.financial.settlement != null
                    ? FinancialResultBanner(
                        currentUserId: me,
                        settlement: widget.financial.settlement!,
                        onExit: widget.onExit,
                        onDispute: widget.onDispute,
                      )
                    : MatchResultBanner(
                        won: match.winnerUserId == me,
                        isDraw: match.resultIsDraw,
                        onExit: widget.onExit,
                      ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// "You", or the player's name with their colour, or just the colour.
String _name(
  LudoView view,
  String userId,
  String me,
  Map<String, String> names,
) {
  if (userId == me) return 'You';
  final colour = view.player(userId)?.colorName;
  final name = names[userId];
  if (name == null) return colour ?? 'A player';
  return colour == null ? name : '$name ($colour)';
}

String _prompt(
  LudoView view,
  String me,
  Map<String, String> names,
  bool myTurn,
  bool iAmOut,
) {
  if (iAmOut) return 'You have been eliminated. You can keep watching.';
  if (myTurn) {
    return view.phase == 'MOVE'
        ? 'You rolled ${view.dice}: choose a token to move.'
        : 'Your turn: roll the die.';
  }
  final current = view.currentTurnUserId;
  if (current == null) return '';
  final who = _name(view, current, me, names);
  return view.phase == 'MOVE'
      ? '$who rolled ${view.dice} and is choosing a token...'
      : 'Waiting for $who to roll...';
}

String _describe(
  LudoEventInfo e,
  LudoView view,
  String me,
  Map<String, String> names,
) {
  final who = _name(view, e.userId, me, names);
  return switch (e.kind) {
    'ROLL' => '$who rolled ${e.value}.',
    'MOVE' =>
      e.to == ludoHome
          ? '$who brought a token home!'
          : e.captured > 0
          ? '$who captured a token!'
          : e.to == 0
          ? '$who brought a token out.'
          : '$who moved token ${(e.token ?? 0) + 1}.',
    'NO_MOVE' => '$who had no move.',
    'THIRD_SIX' => '$who rolled a third 6 in a row: turn over.',
    'ELIMINATED' => '$who ${e.userId == me ? 'were' : 'was'} eliminated.',
    _ => '',
  };
}

String? _outcomeNote(
  MatchInfo match,
  LudoView view,
  String me,
  Map<String, String> names,
) {
  final winner = match.winnerUserId;
  if (winner == null) {
    return match.terminationReason == 'ABANDONED_DISCONNECT'
        ? 'Every remaining player left. All stakes are refunded.'
        : null;
  }
  final mine = view.player(me);
  if (winner == me) {
    final allHome = mine != null && mine.tokensHome == ludoTokensPerPlayer;
    return allHome
        ? 'You got all four tokens home!'
        : 'You are the last player standing.';
  }
  final name = _name(view, winner, me, names);
  return (mine?.eliminated ?? false)
      ? 'You were eliminated. $name won.'
      : '$name won.';
}

/// Each player: colour, tokens home, and whether on turn or eliminated.
class _Players extends StatelessWidget {
  const _Players({
    required this.view,
    required this.me,
    required this.names,
    required this.finished,
  });

  final LudoView view;
  final String me;
  final Map<String, String> names;
  final bool finished;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Wrap(
      alignment: WrapAlignment.center,
      spacing: AppSpacing.sm,
      runSpacing: AppSpacing.xs,
      children: [
        for (final p in view.players)
          Semantics(
            container: true,
            label: [
              p.userId == me ? '${p.colorName}, you' : p.colorName,
              if (p.userId != me && names[p.userId] != null) names[p.userId]!,
              '${p.tokensHome} of 4 home',
              if (p.eliminated) 'eliminated',
              if (!finished && view.currentTurnUserId == p.userId) 'on turn',
            ].join(', '),
            excludeSemantics: true,
            child: Container(
              key: LudoKeys.player(p.userId),
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.sm,
                vertical: AppSpacing.xs,
              ),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: !finished && view.currentTurnUserId == p.userId
                      ? p.color
                      : Colors.transparent,
                  width: 2,
                ),
                color: AppColors.surface,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.circle, size: 14, color: p.color),
                  const SizedBox(width: AppSpacing.xs),
                  Flexible(
                    child: Text(
                      p.eliminated
                          ? '${p.userId == me ? 'You' : names[p.userId] ?? p.colorName}: out'
                          : '${p.userId == me ? 'You' : names[p.userId] ?? p.colorName} ${p.tokensHome}/4',
                      style: textTheme.bodySmall?.copyWith(
                        decoration: p.eliminated
                            ? TextDecoration.lineThrough
                            : null,
                      ),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

class _Die extends StatelessWidget {
  const _Die({required this.value});

  final int? value;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: value == null ? 'Die not rolled yet' : 'Die shows $value',
      excludeSemantics: true,
      child: Container(
        key: LudoKeys.die,
        width: 48,
        height: 48,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          value?.toString() ?? '-',
          style: Theme.of(
            context,
          ).textTheme.titleLarge?.copyWith(color: Colors.black87),
        ),
      ),
    );
  }
}

/// The most recent events, newest first.
class _Events extends StatelessWidget {
  const _Events({required this.view, required this.me, required this.names});

  final LudoView view;
  final String me;
  final Map<String, String> names;

  @override
  Widget build(BuildContext context) {
    final lines = view.events.reversed
        .map((e) => _describe(e, view, me, names))
        .where((l) => l.isNotEmpty)
        .take(3)
        .toList();
    if (lines.isEmpty) return const SizedBox.shrink();
    return Column(
      key: LudoKeys.events,
      children: [
        for (final (i, line) in lines.indexed)
          Text(
            line,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: i == 0 ? null : AppColors.onSurfaceMuted,
            ),
          ),
      ],
    );
  }
}

/// The 15 x 15 board and every token on it. Tokens of the player on turn that
/// can move are highlighted and tappable; the choice buttons under the board
/// offer the same moves as larger targets.
class _Board extends StatelessWidget {
  const _Board({
    super.key,
    required this.view,
    required this.me,
    required this.movable,
    required this.onMoveToken,
  });

  final LudoView view;
  final String me;
  final Set<int> movable;
  final void Function(int token) onMoveToken;

  @override
  Widget build(BuildContext context) {
    return AspectRatio(
      aspectRatio: 1,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final cell = constraints.maxWidth / 15;
          // Tokens sharing a square are fanned out slightly.
          final seen = <Offset, int>{};
          final tokens = <Widget>[];
          for (final p in view.players) {
            if (p.eliminated) continue;
            for (var t = 0; t < p.tokens.length; t++) {
              final center = ludoTokenCenter(p.seat, t, p.tokens[t]);
              final stacked = seen.update(
                center,
                (n) => n + 1,
                ifAbsent: () => 0,
              );
              final shift = stacked * 0.18;
              final size = cell * 0.8;
              final canMove = p.userId == me && movable.contains(t);
              tokens.add(
                Positioned(
                  left: (center.dx + shift) * cell - size / 2,
                  top: (center.dy - shift) * cell - size / 2,
                  width: size,
                  height: size,
                  child: _Token(
                    key: LudoKeys.token(p.userId, t),
                    color: p.color,
                    label:
                        '${p.userId == me ? 'Your' : p.colorName} token ${t + 1}, '
                        '${ludoPlaceName(p.tokens[t])}',
                    highlighted: canMove,
                    onTap: canMove ? () => onMoveToken(t) : null,
                  ),
                ),
              );
            }
          }
          return Stack(
            children: [
              Positioned.fill(
                child: CustomPaint(
                  painter: _BoardPainter(
                    seats: view.players.map((p) => p.seat).toSet(),
                  ),
                ),
              ),
              ...tokens,
            ],
          );
        },
      ),
    );
  }
}

class _Token extends StatelessWidget {
  const _Token({
    super.key,
    required this.color,
    required this.label,
    required this.highlighted,
    required this.onTap,
  });

  final Color color;
  final String label;
  final bool highlighted;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: onTap != null,
      label: highlighted ? '$label, can move' : label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: DecoratedBox(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: color,
            border: Border.all(
              color: highlighted ? Colors.white : Colors.black54,
              width: highlighted ? 3 : 1.5,
            ),
            boxShadow: highlighted
                ? [BoxShadow(color: color, blurRadius: 8, spreadRadius: 2)]
                : null,
          ),
        ),
      ),
    );
  }
}

class _BoardPainter extends CustomPainter {
  _BoardPainter({required this.seats});

  /// Seats in play; empty seats' yards are drawn muted.
  final Set<int> seats;

  @override
  void paint(Canvas canvas, Size size) {
    final cell = size.width / 15;
    final fill = Paint();
    final line = Paint()
      ..color = Colors.black26
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;

    Rect rect(int r, int c, [int h = 1, int w = 1]) =>
        Rect.fromLTWH(c * cell, r * cell, w * cell, h * cell);

    canvas.drawRect(Offset.zero & size, fill..color = const Color(0xFFF5F1E6));

    // Yards.
    for (var seat = 0; seat < 4; seat++) {
      final (r, c) = ludoYardOrigins[seat];
      final color = seats.contains(seat)
          ? ludoSeatColors[seat]
          : ludoSeatColors[seat].withValues(alpha: 0.25);
      canvas.drawRect(rect(r, c, 6, 6), fill..color = color);
      canvas.drawRect(
        rect(r + 1, c + 1, 4, 4),
        fill..color = Colors.white.withValues(alpha: 0.9),
      );
    }

    // Track squares: starts in their seat's colour, stars marked.
    for (var i = 0; i < ludoTrack.length; i++) {
      final (r, c) = ludoTrack[i];
      final start = i % 13 == 0;
      canvas.drawRect(
        rect(r, c),
        fill..color = start ? ludoSeatColors[i ~/ 13] : Colors.white,
      );
      canvas.drawRect(rect(r, c), line);
      if (ludoSafeSquares.contains(i) && !start) {
        _star(canvas, rect(r, c).center, cell * 0.32);
      }
    }

    // Home columns and the centre.
    for (var seat = 0; seat < 4; seat++) {
      for (final (r, c) in ludoHomeColumns[seat]) {
        canvas.drawRect(rect(r, c), fill..color = ludoSeatColors[seat]);
        canvas.drawRect(rect(r, c), line);
      }
    }
    final center = rect(6, 6, 3, 3);
    final mid = center.center;
    final corners = [
      center.topLeft,
      center.topRight,
      center.bottomRight,
      center.bottomLeft,
    ];
    // Seat 0 enters from the left, 1 from the top, 2 right, 3 bottom.
    final sides = [
      [corners[3], corners[0]],
      [corners[0], corners[1]],
      [corners[1], corners[2]],
      [corners[2], corners[3]],
    ];
    for (var seat = 0; seat < 4; seat++) {
      final path = Path()
        ..moveTo(sides[seat][0].dx, sides[seat][0].dy)
        ..lineTo(sides[seat][1].dx, sides[seat][1].dy)
        ..lineTo(mid.dx, mid.dy)
        ..close();
      canvas.drawPath(path, fill..color = ludoSeatColors[seat]);
    }
  }

  void _star(Canvas canvas, Offset c, double r) {
    final path = Path();
    for (var i = 0; i < 10; i++) {
      final radius = i.isEven ? r : r * 0.45;
      final angle = -math.pi / 2 + i * math.pi / 5;
      final x = c.dx + radius * math.cos(angle);
      final y = c.dy + radius * math.sin(angle);
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    path.close();
    canvas.drawPath(path, Paint()..color = Colors.black38);
  }

  @override
  bool shouldRepaint(_BoardPainter old) => old.seats.length != seats.length;
}
