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
import 'ice_hockey_models.dart';

/// Stable keys for tests and other code.
abstract final class IceHockeyKeys {
  static Key lane(int lane) => ValueKey('hockey-lane-$lane');
  static Key goalie(int position) => ValueKey('hockey-goalie-$position');
  static const Key prompt = ValueKey('hockey-prompt');
  static const Key score = ValueKey('hockey-score');
  static const Key lastAttack = ValueKey('hockey-last-attack');
  static Key marks(String userId) => ValueKey('hockey-marks-$userId');
}

/// The Ice Hockey experience (ADR-028): score and period, both players'
/// attacks so far, and the goal end of the rink. Attacking, the player picks
/// one of five lanes; defending, one of four goalie positions, each covering
/// two lanes. Purely a renderer of the server's view: a tap only *sends* a
/// choice, and the defender's choice is never shown to the attacker - the
/// server does not send it.
class IceHockeyScreen extends StatefulWidget {
  const IceHockeyScreen({
    super.key,
    required this.match,
    required this.currentUserId,
    required this.lastRejection,
    required this.onShoot,
    required this.onPositionGoalie,
    required this.onExit,
    required this.onResign,
    this.financial = const MatchFinancialInfo.empty(),
    this.onDispute,
  });

  final MatchInfo match;
  final String currentUserId;
  final String? lastRejection;
  final Future<void> Function(int lane) onShoot;
  final Future<void> Function(int position) onPositionGoalie;
  final VoidCallback onExit;
  final Future<void> Function() onResign;
  final MatchFinancialInfo financial;
  final Future<void> Function(String reason)? onDispute;

  @override
  State<IceHockeyScreen> createState() => _IceHockeyScreenState();
}

class _IceHockeyScreenState extends State<IceHockeyScreen> {
  bool _submitting = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _submitting = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _choose(Future<void> Function() send) {
    HapticFeedback.selectionClick();
    return _run(send);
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
    final view = IceHockeyView.fromJson(match.state);
    final finished = match.isFinished;
    final opponent = match.players.firstWhere(
      (p) => p.userId != me,
      orElse: () => match.players.first,
    );
    final iAttack = view.attackerUserId == me;
    final isMyTurn = !finished && view.awaitingUserId == me;
    final textTheme = Theme.of(context).textTheme;
    final last = view.attacks.isEmpty ? null : view.attacks.last;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Ice Hockey'),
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
                  Icons.sports_hockey,
                  size: 18,
                  semanticLabel: 'Ice Hockey',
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
                  _prompt(view, iAttack, isMyTurn),
                  key: IceHockeyKeys.prompt,
                  textAlign: TextAlign.center,
                  style: textTheme.titleMedium,
                ),
              ],
            ],
            board: _Rink(
              // Attacking: lanes. Defending (or waiting): goalie positions,
              // with the defender's own pending choice highlighted.
              mode: iAttack ? _RinkMode.shoot : _RinkMode.defend,
              enabled: isMyTurn && !_submitting,
              myPendingGoalie: view.pendingGoalie,
              onShoot: (lane) => _choose(() => widget.onShoot(lane)),
              onPositionGoalie: (position) =>
                  _choose(() => widget.onPositionGoalie(position)),
            ),
            footer: [
              if (last != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.md),
                  child: Text(
                    _describe(last, me),
                    key: IceHockeyKeys.lastAttack,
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

String _prompt(IceHockeyView view, bool iAttack, bool myTurn) {
  final at = '${view.periodLabel}, attack ${view.attackNumber}';
  if (iAttack) {
    return myTurn
        ? '$at: you are attacking. Choose a lane to shoot into.'
        : '$at: you are attacking. The goalie is getting set...';
  }
  if (myTurn) return '$at: you are defending. Position your goalie.';
  final goalie = view.pendingGoalie;
  return goalie != null
      ? '$at: your goalie covers lanes ${iceHockeyCoveredLanes(goalie).join(' and ')}. Waiting for the shot...'
      : '$at: you are defending. Waiting for the shot...';
}

String _describe(IceHockeyAttackInfo attack, String me) {
  final shooter = attack.attackerUserId == me ? 'You' : 'They';
  final covered = iceHockeyCoveredLanes(attack.goalie).join('-');
  return attack.scored
      ? 'Attack ${attack.number}: goal! $shooter shot into lane ${attack.lane}; the goalie covered lanes $covered.'
      : 'Attack ${attack.number}: saved! $shooter shot into lane ${attack.lane}; the goalie covered lanes $covered.';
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

  final IceHockeyView view;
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
          key: IceHockeyKeys.score,
          textAlign: TextAlign.center,
          style: textTheme.headlineSmall,
        ),
        Text(
          view.periodLabel,
          textAlign: TextAlign.center,
          style: textTheme.bodySmall?.copyWith(color: AppColors.kingAccent),
        ),
        const SizedBox(height: AppSpacing.sm),
        _AttackMarks(label: 'You', attacks: view.attacksBy(me), userId: me),
        const SizedBox(height: AppSpacing.xs),
        _AttackMarks(
          label: opponentName,
          attacks: view.attacksBy(opponent),
          userId: opponent,
        ),
      ],
    );
  }
}

/// One player's attacks: a filled mark per goal, a cross per save, empty marks
/// for the regulation attacks still to come.
class _AttackMarks extends StatelessWidget {
  const _AttackMarks({
    required this.label,
    required this.attacks,
    required this.userId,
  });

  final String label;
  final List<IceHockeyAttackInfo> attacks;
  final String userId;

  @override
  Widget build(BuildContext context) {
    final upcoming = (iceHockeyRegulationAttacksEach - attacks.length).clamp(
      0,
      iceHockeyRegulationAttacksEach,
    );
    return Wrap(
      key: IceHockeyKeys.marks(userId),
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
        for (final attack in attacks)
          Icon(
            attack.scored ? Icons.circle : Icons.close_rounded,
            size: 16,
            color: attack.scored ? AppColors.secondary : AppColors.error,
            semanticLabel: attack.scored ? 'Goal' : 'Saved',
          ),
        for (var i = 0; i < upcoming; i++)
          const Icon(
            Icons.circle_outlined,
            size: 16,
            color: AppColors.onSurfaceMuted,
            semanticLabel: 'Attack to come',
          ),
      ],
    );
  }
}

enum _RinkMode { shoot, defend }

/// The goal end of the rink: five lanes across the goal mouth. Shooting, each
/// lane is a target. Defending, four goalie positions sit across the crease,
/// each covering the two lanes above it.
class _Rink extends StatelessWidget {
  const _Rink({
    required this.mode,
    required this.enabled,
    required this.myPendingGoalie,
    required this.onShoot,
    required this.onPositionGoalie,
  });

  final _RinkMode mode;
  final bool enabled;
  final int? myPendingGoalie;
  final Future<void> Function(int lane) onShoot;
  final Future<void> Function(int position) onPositionGoalie;

  @override
  Widget build(BuildContext context) {
    final covered = myPendingGoalie == null
        ? const <int>[]
        : iceHockeyCoveredLanes(myPendingGoalie!);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border.all(color: AppColors.secondary, width: 3),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.sm),
        child: Column(
          children: [
            // The goal mouth: five lanes.
            Expanded(
              flex: 3,
              child: Row(
                children: [
                  for (var lane = 1; lane <= iceHockeyLanes; lane++)
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.all(2),
                        child: _Choice(
                          key: IceHockeyKeys.lane(lane),
                          label: '$lane',
                          semantics: 'Lane $lane',
                          enabled: enabled && mode == _RinkMode.shoot,
                          highlighted: covered.contains(lane),
                          onTap: () => onShoot(lane),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            // The crease: four goalie positions, offset half a lane so each
            // sits between the two lanes it covers.
            Expanded(
              flex: 2,
              child: Row(
                children: [
                  const Spacer(),
                  for (var p = 1; p <= iceHockeyGoaliePositions; p++)
                    Expanded(
                      flex: 2,
                      child: Padding(
                        padding: const EdgeInsets.all(2),
                        child: _Choice(
                          key: IceHockeyKeys.goalie(p),
                          label: '$p-${p + 1}',
                          semantics: myPendingGoalie == p
                              ? 'Goalie covering lanes $p and ${p + 1}, your choice'
                              : 'Goalie covering lanes $p and ${p + 1}',
                          enabled: enabled && mode == _RinkMode.defend,
                          highlighted: myPendingGoalie == p,
                          onTap: () => onPositionGoalie(p),
                        ),
                      ),
                    ),
                  const Spacer(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Choice extends StatelessWidget {
  const _Choice({
    super.key,
    required this.label,
    required this.semantics,
    required this.enabled,
    required this.highlighted,
    required this.onTap,
  });

  final String label;
  final String semantics;
  final bool enabled;
  final bool highlighted;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: enabled,
      label: semantics,
      excludeSemantics: true,
      child: Material(
        color: highlighted
            ? AppColors.kingAccent.withValues(alpha: 0.35)
            : enabled
            ? AppColors.primary.withValues(alpha: 0.3)
            : AppColors.background,
        borderRadius: BorderRadius.circular(8),
        child: InkWell(
          borderRadius: BorderRadius.circular(8),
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
