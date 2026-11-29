import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_state.dart';
import '../../core/betting/betting_history_controller.dart';
import '../../core/betting/betting_history_state.dart';
import '../../core/betting/betting_models.dart';
import '../../core/betting/betting_repository.dart';
import '../../core/games/games_repository.dart';
import '../../core/social/social_models.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_radii.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/widgets/error_retry_view.dart';
import '../../core/widgets/loading_view.dart';
import 'betting_presentation.dart';

/// Phase 14.4 (ADR-034): the signed-in player's betting history - finished
/// matches and staked matches still in progress, newest first, each with its
/// financial outcome as the settlement records state it. Filters by outcome,
/// game and date; tapping a row opens the match's financial breakdown.
class BettingHistoryScreen extends StatefulWidget {
  const BettingHistoryScreen({
    super.key,
    required this.repository,
    required this.gamesRepository,
    required this.authController,
  });

  final BettingRepository repository;
  final GamesRepository gamesRepository;
  final AuthController authController;

  @override
  State<BettingHistoryScreen> createState() => _BettingHistoryScreenState();
}

class _BettingHistoryScreenState extends State<BettingHistoryScreen> {
  BettingHistoryController? _controller;
  final ScrollController _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    final auth = widget.authController.state;
    if (auth is AuthAuthenticated) {
      _controller = BettingHistoryController(
        widget.repository,
        widget.gamesRepository,
        myUserId: auth.user.id,
      )..load();
    }
    _scrollController.addListener(_onScroll);
  }

  void _onScroll() {
    if (_scrollController.hasClients &&
        _scrollController.position.extentAfter < 300) {
      _controller?.loadMore();
    }
  }

  @override
  void dispose() {
    _scrollController
      ..removeListener(_onScroll)
      ..dispose();
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    return Scaffold(
      appBar: AppBar(title: const Text('Betting history')),
      body: SafeArea(
        child: controller == null
            ? const ErrorRetryView(
                message: 'Sign in to see your betting history.',
              )
            : ListenableBuilder(
                listenable: controller,
                builder: (context, _) => Column(
                  children: [
                    _FilterBar(controller: controller),
                    Expanded(child: _body(context, controller)),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _body(BuildContext context, BettingHistoryController controller) {
    return switch (controller.state) {
      BettingHistoryLoading() => const LoadingView(),
      BettingHistoryError(message: final message) => ErrorRetryView(
        message: message,
        onRetry: controller.load,
      ),
      BettingHistoryUnauthorized() => Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Your session has expired. Please sign in again.',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.lg),
              OutlinedButton(
                onPressed: widget.authController.logout,
                child: const Text('Sign in again'),
              ),
            ],
          ),
        ),
      ),
      final BettingHistoryLoaded loaded => _list(controller, loaded),
    };
  }

  Widget _list(BettingHistoryController controller, BettingHistoryLoaded s) {
    if (s.items.isEmpty) {
      final filtered = !controller.filter.isEmpty;
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                filtered
                    ? 'No matches fit these filters.'
                    : 'No betting history yet. Finished matches will '
                          'show up here.',
                textAlign: TextAlign.center,
              ),
              if (filtered) ...[
                const SizedBox(height: AppSpacing.lg),
                OutlinedButton(
                  onPressed: () =>
                      controller.setFilter(const BettingHistoryFilter()),
                  child: const Text('Clear filters'),
                ),
              ],
            ],
          ),
        ),
      );
    }

    final showFooter = s.hasMore || s.isLoadingMore || s.loadMoreError != null;
    return RefreshIndicator(
      onRefresh: controller.load,
      child: ListView.builder(
        controller: _scrollController,
        padding: const EdgeInsets.all(AppSpacing.lg),
        itemCount: s.items.length + (showFooter ? 1 : 0),
        itemBuilder: (context, index) {
          if (index < s.items.length) {
            return Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.md),
              child: _BettingTile(item: s.items[index]),
            );
          }
          return _Footer(state: s, onLoadMore: controller.loadMore);
        },
      ),
    );
  }
}

class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});

  final BettingHistoryController controller;

  @override
  Widget build(BuildContext context) {
    final filter = controller.filter;
    final games = controller.games;
    final from = filter.from;
    final to = filter.to;
    final dateLabel = from == null || to == null
        ? 'Any date'
        : '${formatShortDate(from)} - ${formatShortDate(to)}';

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        0,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                _chip('All', filter.outcome == null, () {
                  controller.setFilter(filter.copyWith(outcome: () => null));
                }),
                for (final outcome in bettingOutcomeFilters)
                  _chip(
                    bettingFilterLabel(outcome),
                    filter.outcome == outcome,
                    () => controller.setFilter(
                      filter.copyWith(outcome: () => outcome),
                    ),
                  ),
              ],
            ),
          ),
          Wrap(
            spacing: AppSpacing.md,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (games.isNotEmpty)
                DropdownButton<String?>(
                  key: const Key('betting-game-filter'),
                  value: filter.gameId,
                  hint: const Text('All games'),
                  onChanged: (gameId) => controller.setFilter(
                    filter.copyWith(gameId: () => gameId),
                  ),
                  items: [
                    const DropdownMenuItem<String?>(child: Text('All games')),
                    for (final game in games)
                      DropdownMenuItem<String?>(
                        value: game.id,
                        child: Text(game.displayName),
                      ),
                  ],
                ),
              TextButton.icon(
                key: const Key('betting-date-filter'),
                onPressed: () => _pickDates(context),
                icon: const Icon(Icons.date_range),
                label: Text(dateLabel),
              ),
              if (from != null)
                IconButton(
                  tooltip: 'Clear dates',
                  onPressed: () => controller.setFilter(
                    filter.copyWith(from: () => null, to: () => null),
                  ),
                  icon: const Icon(Icons.clear),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _chip(String label, bool selected, VoidCallback onSelected) {
    return Padding(
      padding: const EdgeInsets.only(right: AppSpacing.sm),
      child: ChoiceChip(
        label: Text(label),
        selected: selected,
        onSelected: selected ? null : (_) => onSelected(),
      ),
    );
  }

  Future<void> _pickDates(BuildContext context) async {
    final now = DateTime.now();
    final filter = controller.filter;
    final from = filter.from;
    final to = filter.to;
    final range = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2024),
      lastDate: DateTime(now.year, now.month, now.day),
      initialDateRange: from != null && to != null
          ? DateTimeRange(start: from, end: to)
          : null,
    );
    if (range == null) return;
    await controller.setFilter(
      filter.copyWith(from: () => range.start, to: () => range.end),
    );
  }
}

class _BettingTile extends StatelessWidget {
  const _BettingTile({required this.item});

  final BettingHistoryItem item;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final outcome = item.outcome;
    final financial = item.financial;
    final color = bettingOutcomeColor(outcome);
    final amount = bettingRowAmount(outcome, financial);

    return MergeSemantics(
      child: Material(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(AppRadii.lg),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => context.push('/betting-history/${item.entry.id}'),
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.md),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ExcludeSemantics(
                  child: Container(
                    width: 40,
                    height: 40,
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
                        bettingOutcomeLabel(
                          outcome,
                          financial,
                          item.entry.match.status,
                        ),
                        style: theme.textTheme.titleSmall?.copyWith(
                          color: color,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        '${item.gameLabel} · vs ${item.opponentLabel}',
                        style: theme.textTheme.bodyMedium,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        formatShortDate(item.entry.match.createdAt.toLocal()),
                        style: theme.textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Text(
                  amount,
                  style: theme.textTheme.titleSmall?.copyWith(color: color),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer({required this.state, required this.onLoadMore});

  final BettingHistoryLoaded state;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    if (state.isLoadingMore) {
      return const Padding(
        padding: EdgeInsets.all(AppSpacing.lg),
        child: Center(
          child: SizedBox(
            width: 24,
            height: 24,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    final error = state.loadMoreError;
    if (error != null) {
      return Column(
        children: [
          Text(error, textAlign: TextAlign.center),
          TextButton(onPressed: onLoadMore, child: const Text('Retry')),
        ],
      );
    }
    return Center(
      child: TextButton(onPressed: onLoadMore, child: const Text('Load more')),
    );
  }
}
