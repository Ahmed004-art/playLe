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
import 'penalty_models.dart';

/// Stable keys for tests and other code.
abstract final class PenaltyKeys {
  static Key zone(String direction) => ValueKey('penalty-zone-$direction');
  static const Key prompt = ValueKey('penalty-prompt');
  static const Key score = ValueKey('penalty-score');
  static const Key lastKick = ValueKey('penalty-last-kick');
  static Key kickMarks(String userId) => ValueKey('penalty-marks-$userId');
}

/// The Penalty Shootout experience (ADR-027): the score, both players' kicks
/// so far, the goal with three zones to choose from, and the last kick's
/// result once it is resolved. Purely a renderer of the server's view: a tap
/// only *sends* a direction. The goalkeeper's choice is never shown to the
/// kicker - the server does not send it.
class PenaltyShootoutScreen extends StatefulWidget {
  const PenaltyShootoutScreen({
    super.key,
    required this.match,
    required this.currentUserId,
    required this.lastRejection,
    required this.onChoose,
    required this.onExit,
    required this.onResign,
    this.financial = const MatchFinancialInfo.empty(),
    this.onDispute,
  });

  final MatchInfo match;
  final String currentUserId;
  final String? lastRejection;
  final Future<void> Function(String direction) onChoose;
  final VoidCallback onExit;
  final Future<void> Function() onResign;
  final MatchFinancialInfo financial;
  final Future<void> Function(String reason)? onDispute;

  @override
  State<PenaltyShootoutScreen> createState() => _PenaltyShootoutScreenState();
}

class _PenaltyShootoutScreenState extends State<PenaltyShootoutScreen> {
  bool _submitting = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _submitting = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _choose(String direction) {
    HapticFeedback.selectionClick();
    return _run(() => widget.onChoose(direction));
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
    final view = PenaltyShootoutView.fromJson(match.state);
    final finished = match.isFinished;
    final opponent = match.players.firstWhere(
      (p) => p.userId != me,
      orElse: () => match.players.first,
    );
    final iKick = view.kickerUserId == me;
    final isMyTurn = !finished && view.awaitingUserId == me;
    final textTheme = Theme.of(context).textTheme;
    final last = view.kicks.isEmpty ? null : view.kicks.last;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Penalty Shootout'),
        leading: IconButton(
          icon: const Icon(Icons.close),
          tooltip: 'Leave match',
          onPressed: widget.onExit,
        ),
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: BoardMatchLayout(
            header: [
              MatchStatusBar(
                leading: const Icon(
                  Icons.sports_soccer,
                  size: 18,
                  semanticLabel: 'Penalty Shootout',
                ),
                opponentConnected: opponent.connected,
                opponentName: opponent.label,
                isMyTurn: isMyTurn,
                finished: finished,
                turnDeadlineAt: match.turnDeadlineAt,
              ),
              if (widget.financial.isFinanciallyBacked) ...[
                const SizedBox(height: AppSpacing.sm),
                MatchStakeStatusBar(stake: widget.financial.stake!),
              ],
              if (!finished)
                MatchActionBar(
                  supportsResignation: match.supportsResignation,
                  supportsDraws: match.supportsDraws,
                  busy: _submitting,
                  onResign: _handleResign,
                  onOfferDraw: () {},
                ),
              const SizedBox(height: AppSpacing.md),
              _Scoreboard(
                view: view,
                me: me,
                opponent: opponent.userId,
                opponentName: opponent.label ?? 'Opponent',
              ),
              if (!finished) ...[
                const SizedBox(height: AppSpacing.md),
                Text(
                  _prompt(view, me, iKick, isMyTurn),
                  key: PenaltyKeys.prompt,
                  textAlign: TextAlign.center,
                  style: textTheme.titleMedium,
                ),
              ],
            ],
            board: _Goal(
              enabled: isMyTurn && !_submitting,
              myPendingDive: view.pendingDive,
              onChoose: _choose,
            ),
            footer: [
              if (last != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.md),
                  child: Text(
                    _describe(last, me),
                    key: PenaltyKeys.lastKick,
                    textAlign: TextAlign.center,
                    style: textTheme.bodyMedium,
                  ),
                ),
              if (widget.lastRejection != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.md),
                  child: Text(
                    widget.lastRejection!,
                    style: const TextStyle(color: AppColors.error),
                    textAlign: TextAlign.center,
                  ),
                ),
              if (finished) ...[
                if (_outcomeNote(match, me) case final note?)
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

String _prompt(PenaltyShootoutView view, String me, bool iKick, bool myTurn) {
  final kick = view.inSuddenDeath
      ? 'Sudden death, kick ${view.kickNumber}'
      : 'Kick ${view.kickNumber}';
  if (iKick) {
    return myTurn
        ? '$kick: you are taking it. Choose where to shoot.'
        : '$kick: you are taking it. The goalkeeper is choosing...';
  }
  if (myTurn) return '$kick: you are in goal. Choose where to dive.';
  return view.pendingDive != null
      ? '$kick: you dived ${penaltyDirectionLabel(view.pendingDive!).toLowerCase()}. Waiting for the shot...'
      : '$kick: you are in goal. Waiting for the shot...';
}

String _describe(PenaltyKickInfo kick, String me) {
  final shooter = kick.kickerUserId == me ? 'You' : 'They';
  final shot = penaltyDirectionLabel(kick.shot).toLowerCase();
  final dive = penaltyDirectionLabel(kick.dive).toLowerCase();
  return kick.scored
      ? 'Kick ${kick.number}: goal! $shooter shot $shot, the keeper dived $dive.'
      : 'Kick ${kick.number}: saved! $shooter shot $shot, the keeper dived $dive.';
}

String? _outcomeNote(MatchInfo match, String me) {
  final iWon = match.winnerUserId == me;
  return switch (match.terminationReason) {
    'RESIGNATION' => iWon ? 'Your opponent resigned.' : 'You resigned.',
    'TURN_TIMEOUT' =>
      iWon
          ? 'Your opponent ran out of time.'
          : 'You ran out of time to choose.',
    'ABANDONED_DISCONNECT' => iWon ? 'Your opponent left the match.' : null,
    _ => null,
  };
}

class _Scoreboard extends StatelessWidget {
  const _Scoreboard({
    required this.view,
    required this.me,
    required this.opponent,
    required this.opponentName,
  });

  final PenaltyShootoutView view;
  final String me;
  final String opponent;
  final String opponentName;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      children: [
        Text(
          'You ${view.goalsFor(me)} - ${view.goalsFor(opponent)} $opponentName',
          key: PenaltyKeys.score,
          textAlign: TextAlign.center,
          style: textTheme.headlineSmall,
        ),
        const SizedBox(height: AppSpacing.sm),
        _KickMarks(label: 'You', kicks: view.kicksBy(me), userId: me),
        const SizedBox(height: AppSpacing.xs),
        _KickMarks(
          label: opponentName,
          kicks: view.kicksBy(opponent),
          userId: opponent,
        ),
      ],
    );
  }
}

/// One player's kicks: a filled mark per goal, a cross per save, and empty
/// marks for the regulation kicks still to come.
class _KickMarks extends StatelessWidget {
  const _KickMarks({
    required this.label,
    required this.kicks,
    required this.userId,
  });

  final String label;
  final List<PenaltyKickInfo> kicks;
  final String userId;

  @override
  Widget build(BuildContext context) {
    final upcoming = (penaltyRegulationKicksEach - kicks.length).clamp(
      0,
      penaltyRegulationKicksEach,
    );
    return Wrap(
      key: PenaltyKeys.kickMarks(userId),
      alignment: WrapAlignment.center,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: AppSpacing.xs,
      runSpacing: AppSpacing.xs,
      children: [
        SizedBox(
          width: 72,
          // A player's name can be long (ADR-031): one line, shortened.
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        for (final kick in kicks)
          Icon(
            kick.scored ? Icons.circle : Icons.close_rounded,
            size: 16,
            color: kick.scored ? AppColors.secondary : AppColors.error,
            semanticLabel: kick.scored ? 'Goal' : 'Saved',
          ),
        for (var i = 0; i < upcoming; i++)
          const Icon(
            Icons.circle_outlined,
            size: 16,
            color: AppColors.onSurfaceMuted,
            semanticLabel: 'Kick to come',
          ),
      ],
    );
  }
}

/// The goal mouth with one zone per direction. The goalkeeper's own pending
/// choice (only ever sent to them) is highlighted.
class _Goal extends StatelessWidget {
  const _Goal({
    required this.enabled,
    required this.myPendingDive,
    required this.onChoose,
  });

  final bool enabled;
  final String? myPendingDive;
  final Future<void> Function(String direction) onChoose;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: AspectRatio(
        aspectRatio: 1.6,
        child: DecoratedBox(
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.onBackground, width: 4),
            borderRadius: const BorderRadius.vertical(top: Radius.circular(8)),
          ),
          child: Row(
            children: [
              for (final direction in penaltyDirections)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.xs),
                    child: _Zone(
                      direction: direction,
                      enabled: enabled,
                      chosen: myPendingDive == direction,
                      onTap: () => onChoose(direction),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Zone extends StatelessWidget {
  const _Zone({
    required this.direction,
    required this.enabled,
    required this.chosen,
    required this.onTap,
  });

  final String direction;
  final bool enabled;
  final bool chosen;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = penaltyDirectionLabel(direction);
    return Semantics(
      button: true,
      enabled: enabled,
      label: chosen ? '$label, your choice' : label,
      child: Material(
        color: chosen
            ? AppColors.kingAccent.withValues(alpha: 0.35)
            : enabled
            ? AppColors.primary.withValues(alpha: 0.25)
            : AppColors.surface,
        borderRadius: BorderRadius.circular(6),
        child: InkWell(
          key: PenaltyKeys.zone(direction),
          borderRadius: BorderRadius.circular(6),
          onTap: enabled ? onTap : null,
          child: Center(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.xs),
                child: Text(
                  label,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
