import 'package:flutter/material.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_state.dart';
import '../../core/betting/betting_models.dart';
import '../../core/games/games_repository.dart';
import '../../core/logging/app_logger.dart';
import '../../core/match/match_models.dart';
import '../../core/match/match_repository.dart';
import '../../core/match_stakes/match_stake_models.dart';
import '../../core/social/social_errors.dart';
import '../../core/social/social_models.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_radii.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/wallet/money_format.dart';
import '../../core/widgets/error_retry_view.dart';
import '../../core/widgets/loading_view.dart';
import 'betting_presentation.dart';

/// Phase 14.4 (ADR-034): one match's financial breakdown, built only from the
/// existing `GET /matches/:id` and `GET /matches/:id/financial` endpoints -
/// both of which already 404 for anyone who did not play the match. Amounts
/// are copied from the stake and settlement records; anything not yet
/// recorded is shown as not yet known, never as zero.
class BettingDetailScreen extends StatefulWidget {
  const BettingDetailScreen({
    super.key,
    required this.matchId,
    required this.matchRepository,
    required this.gamesRepository,
    required this.authController,
  });

  final String matchId;
  final MatchRepository matchRepository;
  final GamesRepository gamesRepository;
  final AuthController authController;

  @override
  State<BettingDetailScreen> createState() => _BettingDetailScreenState();
}

class _Loaded {
  const _Loaded(this.match, this.financial, this.gameLabel);
  final MatchInfo match;
  final MatchFinancialInfo financial;
  final String gameLabel;
}

class _BettingDetailScreenState extends State<BettingDetailScreen> {
  _Loaded? _loaded;
  String? _error;
  bool _loading = true;

  String? get _myUserId {
    final auth = widget.authController.state;
    return auth is AuthAuthenticated ? auth.user.id : null;
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<Object>([
        widget.matchRepository.getMatch(widget.matchId),
        widget.matchRepository.getFinancial(widget.matchId),
      ]);
      final match = results[0] as MatchInfo;
      final financial = results[1] as MatchFinancialInfo;
      var gameLabel = prettyGameName(match.gameId);
      try {
        final games = await widget.gamesRepository.listGames();
        for (final game in games) {
          if (game.id == match.gameId) gameLabel = game.displayName;
        }
      } catch (e) {
        AppLogger.instance.warning('Failed to load game names: $e');
      }
      if (!mounted) return;
      setState(() {
        _loaded = _Loaded(match, financial, gameLabel);
        _loading = false;
      });
    } catch (e) {
      AppLogger.instance.warning('Failed to load match finances: $e');
      if (!mounted) return;
      setState(() {
        _error = classifyFailure(e) == SocialFailureKind.notFound
            ? 'Match not found.'
            : friendlyFailureMessage(e);
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final myUserId = _myUserId;
    final loaded = _loaded;
    final error = _error;
    final Widget body;
    if (myUserId == null) {
      body = const ErrorRetryView(message: 'Sign in to see this match.');
    } else if (_loading) {
      body = const LoadingView();
    } else if (error != null || loaded == null) {
      body = ErrorRetryView(
        message: error ?? 'Something went wrong.',
        onRetry: _load,
      );
    } else {
      body = _Breakdown(loaded: loaded, myUserId: myUserId);
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Match finances')),
      body: SafeArea(child: body),
    );
  }
}

class _Breakdown extends StatelessWidget {
  const _Breakdown({required this.loaded, required this.myUserId});

  final _Loaded loaded;
  final String myUserId;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final match = loaded.match;
    final described = describeFinancialOutcome(loaded.financial, myUserId);
    final outcome = described.outcome;
    final f = described.financial;
    final color = bettingOutcomeColor(outcome);

    final opponents = match.players.where((p) => p.userId != myUserId);
    final opponentLabel = opponents.isEmpty
        ? 'Unknown opponent'
        : opponents.map((p) => p.label ?? 'Player unavailable').join(', ');
    final gameResult = describeMatchResult(
      MatchHistoryEntry(
        id: match.id,
        gameId: match.gameId,
        status: match.status,
        winnerUserId: match.winnerUserId,
        resultIsDraw: match.resultIsDraw,
        terminationReason: match.terminationReason,
        playerUserIds: [for (final p in match.players) p.userId],
        // The result does not depend on dates; `MatchInfo` carries none.
        createdAt: DateTime.fromMillisecondsSinceEpoch(0),
        completedAt: null,
      ),
      myUserId,
    );

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        Row(
          children: [
            ExcludeSemantics(
              child: Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: color.withValues(alpha: 0.18),
                ),
                child: Icon(bettingOutcomeIcon(outcome), color: color),
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    bettingOutcomeLabel(outcome, f, match.status),
                    style: theme.textTheme.headlineSmall?.copyWith(
                      color: color,
                    ),
                  ),
                  Text(
                    '${loaded.gameLabel} · vs $opponentLabel',
                    style: theme.textTheme.bodyMedium,
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          bettingOutcomeExplanation(outcome, f, match.status),
          style: theme.textTheme.bodyMedium,
        ),
        const SizedBox(height: AppSpacing.lg),
        _Card(
          title: 'Game result',
          rows: [
            _Row(
              'Result',
              gameResult.detail == null
                  ? gameResult.label
                  : '${gameResult.label} - ${gameResult.detail}',
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.md),
        if (f == null)
          const _Card(
            title: 'Money',
            rows: [_Row('Stake', 'None - free match')],
          )
        else
          _Card(title: 'Money', rows: _moneyRows(outcome, f)),
      ],
    );
  }

  List<_Row> _moneyRows(BettingOutcome outcome, BettingFinancials f) {
    String money(String minor) =>
        formatMinorAmount(minor, currency: f.currency);
    // An unresolved outcome shows no outcome amounts at all - not even the
    // settlement's pool and fee - only that it is under review (review L2).
    final unresolved = outcome == BettingOutcome.unresolved;
    final notYet = unresolved ? 'Under review' : 'Not settled yet';
    final pool = unresolved ? null : f.poolAmountMinor;
    final fee = unresolved ? null : f.platformFeeAmountMinor;
    final payout = unresolved ? null : f.payoutAmountMinor;
    final net = unresolved ? null : f.netAmountMinor;
    final settledAt = f.settledAt;

    // Whether the stake was actually taken (review L1): only a pending match
    // can still take it; once over, an untaken stake was never taken.
    final String stake;
    if (f.stakeHeld) {
      stake = money(f.stakeAmountMinor);
    } else if (outcome == BettingOutcome.pending) {
      stake = '${money(f.stakeAmountMinor)} (not yet taken)';
    } else {
      stake = '${money(f.stakeAmountMinor)} (not taken)';
    }

    return [
      _Row('Your stake', stake),
      _Row(
        outcome == BettingOutcome.refund ? 'Refunded pool' : 'Total pool',
        pool == null ? notYet : money(pool),
      ),
      _Row(
        'Platform fee',
        fee == null
            ? notYet
            : BigInt.parse(fee) == BigInt.zero
            ? 'None'
            : money(fee),
      ),
      _Row('Your payout', payout == null ? notYet : money(payout)),
      _Row(
        'Net result',
        net == null
            ? notYet
            : formatSignedMinorAmount(net, currency: f.currency),
        emphasis: net == null ? null : _netColor(net),
      ),
      _Row('Settlement', _settlementLabel(f)),
      if (settledAt != null)
        _Row('Settled on', formatShortDate(settledAt.toLocal())),
    ];
  }

  Color _netColor(String net) {
    final value = BigInt.parse(net);
    if (value > BigInt.zero) return AppColors.secondary;
    if (value < BigInt.zero) return AppColors.error;
    return AppColors.onSurfaceMuted;
  }

  String _settlementLabel(BettingFinancials f) {
    switch (f.settlementStatus) {
      case 'COMPLETED':
        return 'Completed';
      case 'FAILED':
        return 'Failed - under review';
      case 'PENDING':
        return 'In progress';
      default:
        return f.stakeStatus == 'FAILED'
            ? 'Failed - under review'
            : 'Not settled yet';
    }
  }
}

class _Row {
  const _Row(this.label, this.value, {this.emphasis});
  final String label;
  final String value;
  final Color? emphasis;
}

class _Card extends StatelessWidget {
  const _Card({required this.title, required this.rows});

  final String title;
  final List<_Row> rows;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(AppRadii.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: theme.textTheme.titleMedium),
          const SizedBox(height: AppSpacing.sm),
          for (final row in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
              child: MergeSemantics(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(row.label, style: theme.textTheme.bodyMedium),
                    ),
                    const SizedBox(width: AppSpacing.md),
                    Flexible(
                      child: Text(
                        row.value,
                        textAlign: TextAlign.end,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: row.emphasis,
                          fontWeight: row.emphasis == null
                              ? null
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
