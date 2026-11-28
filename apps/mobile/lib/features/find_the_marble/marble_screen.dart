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
import 'marble_models.dart';

/// Stable keys for tests and other code.
abstract final class MarbleKeys {
  static Key cup(int cup) => ValueKey('marble-cup-$cup');
  static const Key prompt = ValueKey('marble-prompt');
  static const Key score = ValueKey('marble-score');
  static const Key lastRound = ValueKey('marble-last-round');
  static Key marks(String userId) => ValueKey('marble-marks-$userId');
}

/// The Find the Marble experience (ADR-029): the score, both players' seeking
/// rounds so far, and three cups. Hiding, the player taps the cup to hide the
/// marble under; seeking, the cup to look under. Purely a renderer of the
/// server's view: a tap only *sends* a choice, and the hidden cup is never
/// shown to the seeker - the server does not send it. No shuffle animation.
class FindTheMarbleScreen extends StatefulWidget {
  const FindTheMarbleScreen({
    super.key,
    required this.match,
    required this.currentUserId,
    required this.lastRejection,
    required this.onHide,
    required this.onGuess,
    required this.onExit,
    required this.onResign,
    this.financial = const MatchFinancialInfo.empty(),
    this.onDispute,
  });

  final MatchInfo match;
  final String currentUserId;
  final String? lastRejection;
  final Future<void> Function(int cup) onHide;
  final Future<void> Function(int cup) onGuess;
  final VoidCallback onExit;
  final Future<void> Function() onResign;
  final MatchFinancialInfo financial;
  final Future<void> Function(String reason)? onDispute;

  @override
  State<FindTheMarbleScreen> createState() => _FindTheMarbleScreenState();
}

class _FindTheMarbleScreenState extends State<FindTheMarbleScreen> {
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
    final view = FindTheMarbleView.fromJson(match.state);
    final finished = match.isFinished;
    final opponent = match.players.firstWhere(
      (p) => p.userId != me,
      orElse: () => match.players.first,
    );
    final iSeek = view.seekerUserId == me;
    final isMyTurn = !finished && view.awaitingUserId == me;
    final textTheme = Theme.of(context).textTheme;
    final last = view.rounds.isEmpty ? null : view.rounds.last;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Find the Marble'),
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
                  Icons.circle,
                  size: 18,
                  semanticLabel: 'Find the Marble',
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
                  _prompt(view, iSeek, isMyTurn),
                  key: MarbleKeys.prompt,
                  textAlign: TextAlign.center,
                  style: textTheme.titleMedium,
                ),
              ],
            ],
            board: _Cups(
              enabled: isMyTurn && !_submitting,
              myHiddenCup: view.pendingCup,
              onTap: (cup) {
                HapticFeedback.selectionClick();
                _run(() => iSeek ? widget.onGuess(cup) : widget.onHide(cup));
              },
            ),
            footer: [
              if (last != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.md),
                  child: Text(
                    _describe(last, me),
                    key: MarbleKeys.lastRound,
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

String _prompt(FindTheMarbleView view, bool iSeek, bool myTurn) {
  final at = view.roundLabel;
  if (iSeek) {
    return myTurn
        ? '$at: you are seeking. Which cup is the marble under?'
        : '$at: you are seeking. The marble is being hidden...';
  }
  if (myTurn) return '$at: you are hiding. Choose a cup for the marble.';
  final cup = view.pendingCup;
  return cup != null
      ? '$at: you hid the marble under cup $cup. Waiting for the guess...'
      : '$at: you are hiding. Waiting for the guess...';
}

String _describe(MarbleRoundInfo round, String me) {
  final seeker = round.seekerUserId == me ? 'You' : 'They';
  return round.found
      ? 'Round ${round.number}: found! $seeker picked cup ${round.guessedCup}.'
      : 'Round ${round.number}: missed. $seeker picked cup ${round.guessedCup}; '
            'the marble was under cup ${round.hiddenCup}.';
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

  final FindTheMarbleView view;
  final String me;
  final String opponent;
  final String opponentName;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      children: [
        Text(
          'You ${view.pointsFor(me)} - ${view.pointsFor(opponent)} $opponentName',
          key: MarbleKeys.score,
          textAlign: TextAlign.center,
          style: textTheme.headlineSmall,
        ),
        const SizedBox(height: AppSpacing.sm),
        _RoundMarks(label: 'You', rounds: view.roundsSoughtBy(me), userId: me),
        const SizedBox(height: AppSpacing.xs),
        _RoundMarks(
          label: opponentName,
          rounds: view.roundsSoughtBy(opponent),
          userId: opponent,
        ),
      ],
    );
  }
}

/// One player's seeking rounds: a filled mark per find, a cross per miss,
/// empty marks for the regulation rounds still to come.
class _RoundMarks extends StatelessWidget {
  const _RoundMarks({
    required this.label,
    required this.rounds,
    required this.userId,
  });

  final String label;
  final List<MarbleRoundInfo> rounds;
  final String userId;

  @override
  Widget build(BuildContext context) {
    final upcoming = (marbleRegulationRoundsEach - rounds.length).clamp(
      0,
      marbleRegulationRoundsEach,
    );
    return Wrap(
      key: MarbleKeys.marks(userId),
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
        for (final round in rounds)
          Icon(
            round.found ? Icons.circle : Icons.close_rounded,
            size: 16,
            color: round.found ? AppColors.secondary : AppColors.error,
            semanticLabel: round.found ? 'Found' : 'Missed',
          ),
        for (var i = 0; i < upcoming; i++)
          const Icon(
            Icons.circle_outlined,
            size: 16,
            color: AppColors.onSurfaceMuted,
            semanticLabel: 'Round to come',
          ),
      ],
    );
  }
}

/// Three cups side by side. The hider's own cup, once chosen, shows the
/// marble; nobody else ever sees where it is until the round is resolved.
class _Cups extends StatelessWidget {
  const _Cups({
    required this.enabled,
    required this.myHiddenCup,
    required this.onTap,
  });

  final bool enabled;
  final int? myHiddenCup;
  final void Function(int cup) onTap;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.sm),
        child: Row(
          children: [
            for (var cup = 1; cup <= marbleCups; cup++)
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.xs),
                  child: _Cup(
                    key: MarbleKeys.cup(cup),
                    cup: cup,
                    enabled: enabled,
                    hasMarble: myHiddenCup == cup,
                    onTap: () => onTap(cup),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Cup extends StatelessWidget {
  const _Cup({
    super.key,
    required this.cup,
    required this.enabled,
    required this.hasMarble,
    required this.onTap,
  });

  final int cup;
  final bool enabled;
  final bool hasMarble;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: enabled,
      label: hasMarble ? 'Cup $cup, marble hidden here' : 'Cup $cup',
      excludeSemantics: true,
      child: Material(
        color: hasMarble
            ? AppColors.kingAccent.withValues(alpha: 0.35)
            : enabled
            ? AppColors.primary.withValues(alpha: 0.3)
            : AppColors.background,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: enabled ? onTap : null,
          child: Center(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.sm),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      hasMarble ? Icons.circle : Icons.coffee_outlined,
                      size: 40,
                      color: hasMarble
                          ? AppColors.kingAccent
                          : AppColors.onSurfaceMuted,
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      'Cup $cup',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
