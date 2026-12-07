import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_state.dart';
import '../../core/games/game_models.dart';
import '../../core/games/games_repository.dart';
import '../../core/social/player_profile_controller.dart';
import '../../core/social/player_profile_state.dart';
import '../../core/social/social_actions.dart';
import '../../core/social/social_models.dart';
import '../../core/social/social_repository.dart';
import '../../core/reports/report_player_sheet.dart';
import '../../core/reports/report_repository.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_radii.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/widgets/error_retry_view.dart';
import '../../core/widgets/loading_view.dart';
import '../../core/widgets/player_avatar.dart';
import '../../core/widgets/surface_card.dart';
import 'social_action_ui.dart';

/// A player's public profile: who they are and their win/draw/loss record
/// from completed matches (Phase 12, `GET /users/:id/profile`). Used for the
/// signed-in player's own profile and for anyone else's.
///
/// It shows exactly what the profile endpoint returns and nothing else: no
/// email, phone, date of birth, wallet, stake or transaction data is ever
/// requested or displayed, and there is no avatar image (the API has none), so
/// the player's initials are shown instead.
///
/// **Relationship actions (Phase 14.7 - ADR-037).** On someone else's profile
/// the screen offers what fits the relationship the server reported:
/// - **None:** Add friend, Block.
/// - **Request sent:** Cancel request, Block.
/// - **Request received:** Accept, Decline, Block.
/// - **Friends:** Challenge, Remove friend, Block.
/// - **Blocked by you:** Unblock.
/// - **Your own profile, or a state this app does not know:** nothing.
/// Remove and Block ask first, with the same dialogs as the Friends screen.
/// Only one action runs at a time, and the profile is re-fetched after each.
///
/// The screen owns its [PlayerProfileController]: created once in
/// [initState], replaced only if [userId] changes, disposed with the screen.
/// Network calls never happen in `build`.
class PlayerProfileScreen extends StatefulWidget {
  const PlayerProfileScreen({
    super.key,
    required this.userId,
    required this.repository,
    required this.authController,
    this.reportRepository,
    this.gamesRepository,
    this.createChallenge,
  });

  final String userId;
  final SocialRepository repository;

  /// The free-play challenge flow (Phase 14.7): with both given, a friend's
  /// profile offers Challenge, exactly as the Friends tab does.
  final GamesRepository? gamesRepository;
  final CreateChallenge? createChallenge;

  /// Phase 14.5 (ADR-035): when given, someone else's loaded profile offers
  /// "Report player". Never shown on the player's own profile.
  final ReportRepository? reportRepository;

  /// Used to recognise the player's own profile, and to sign them out when
  /// their session turns out to have expired.
  final AuthController authController;

  @override
  State<PlayerProfileScreen> createState() => _PlayerProfileScreenState();
}

class _PlayerProfileScreenState extends State<PlayerProfileScreen> {
  late PlayerProfileController _controller;

  @override
  void initState() {
    super.initState();
    _controller = _createController();
    _controller.load();
  }

  PlayerProfileController _createController() {
    return PlayerProfileController(
      widget.repository,
      userId: widget.userId,
      gamesRepository: widget.gamesRepository,
      createChallenge: widget.createChallenge,
    );
  }

  @override
  void didUpdateWidget(PlayerProfileScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.userId != widget.userId ||
        !identical(oldWidget.repository, widget.repository)) {
      _controller.dispose();
      _controller = _createController();
      _controller.load();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  /// Runs one relationship action and tells the player what the server said.
  Future<void> _run(
    Future<SocialActionResult> action, {
    GameInfo? challengedGame,
  }) async {
    final result = await action;
    if (!mounted) {
      return;
    }
    showSocialActionResult(
      context,
      result,
      onSignIn: widget.authController.logout,
      challengedGame: challengedGame,
    );
  }

  Future<void> _removeFriend(PlayerProfile profile) async {
    if (await confirmRemoveFriend(context, profile.displayLabel) && mounted) {
      await _run(_controller.removeFriend());
    }
  }

  Future<void> _block(PlayerProfile profile) async {
    if (await confirmBlockPlayer(context, profile.displayLabel) && mounted) {
      await _run(_controller.blockPlayer());
    }
  }

  Future<void> _challenge(PlayerProfile profile) async {
    final game = await pickChallengeGame(
      context,
      playerName: profile.displayLabel,
      loadGames: _controller.loadChallengeGamesForPicker,
    );
    if (game == null || !mounted) {
      return;
    }
    await _run(_controller.challenge(game), challengedGame: game);
  }

  Widget? _actionsFor(PlayerProfile profile, bool isOwn) {
    if (isOwn) {
      return null;
    }
    final c = _controller;
    return RelationshipActions(
      relationship: profile.relationship,
      busy: c.isActing,
      onAddFriend: () => _run(c.sendFriendRequest()),
      onCancelRequest: () => _run(c.cancelFriendRequest()),
      onAccept: () => _run(c.acceptFriendRequest()),
      onDecline: () => _run(c.declineFriendRequest()),
      onRemove: () => _removeFriend(profile),
      onBlock: () => _block(profile),
      onUnblock: () => _run(c.unblockPlayer()),
      onChallenge: c.canChallenge ? () => _challenge(profile) : null,
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = widget.authController.state;
    final myUserId = auth is AuthAuthenticated ? auth.user.id : null;
    final isOwn = myUserId != null && myUserId == widget.userId;

    return Scaffold(
      appBar: AppBar(
        title: Text(isOwn ? 'My profile' : 'Player profile'),
        actions: [
          if (!isOwn && widget.reportRepository != null)
            ListenableBuilder(
              listenable: _controller,
              builder: (context, _) {
                final state = _controller.state;
                if (state is! PlayerProfileLoaded) {
                  return const SizedBox.shrink();
                }
                return IconButton(
                  key: const Key('profile-report-button'),
                  tooltip: 'Report player',
                  icon: const Icon(Icons.flag_outlined),
                  onPressed: () => reportPlayer(
                    context,
                    repository: widget.reportRepository!,
                    reportedUserId: widget.userId,
                    reportedName: state.profile.displayLabel,
                  ),
                );
              },
            ),
        ],
      ),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _controller,
          builder: (context, _) {
            final state = _controller.state;
            return switch (state) {
              PlayerProfileLoading() => const LoadingView(),
              PlayerProfileLoaded(profile: final profile) => _ProfileContent(
                profile: profile,
                isOwn: isOwn,
                actions: _actionsFor(profile, isOwn),
              ),
              PlayerProfileNotFound() => _ProfileMessage(
                icon: Icons.person_off_outlined,
                title: 'Player not found',
                message: "This player isn't available.",
                actionLabel: 'Go back',
                onAction: () => _goBack(context),
              ),
              PlayerProfileUnauthorized() => _ProfileMessage(
                icon: Icons.lock_outline,
                title: 'Session expired',
                message: 'Your session has expired. Please sign in again.',
                actionLabel: 'Sign in again',
                onAction: widget.authController.logout,
              ),
              PlayerProfileError(message: final message) => ErrorRetryView(
                message: message,
                onRetry: _controller.load,
              ),
            };
          },
        ),
      ),
    );
  }

  void _goBack(BuildContext context) {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/account');
    }
  }
}

class _ProfileMessage extends StatelessWidget {
  const _ProfileMessage({
    required this.icon,
    required this.title,
    required this.message,
    required this.actionLabel,
    required this.onAction,
  });

  final IconData icon;
  final String title;
  final String message;
  final String actionLabel;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(AppSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 48, color: AppColors.onSurfaceMuted),
            const SizedBox(height: AppSpacing.lg),
            Text(
              title,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: AppColors.onSurfaceMuted),
            ),
            const SizedBox(height: AppSpacing.xl),
            OutlinedButton(onPressed: onAction, child: Text(actionLabel)),
          ],
        ),
      ),
    );
  }
}

class _ProfileContent extends StatelessWidget {
  const _ProfileContent({
    required this.profile,
    required this.isOwn,
    required this.actions,
  });

  final PlayerProfile profile;
  final bool isOwn;

  /// The relationship actions, or `null` on the player's own profile.
  final Widget? actions;

  @override
  Widget build(BuildContext context) {
    final actions = this.actions;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _ProfileHeader(profile: profile, isOwn: isOwn),
          if (actions != null) ...[
            const SizedBox(height: AppSpacing.md),
            actions,
          ],
          const SizedBox(height: AppSpacing.lg),
          _RecordCard(profile: profile),
          const SizedBox(height: AppSpacing.lg),
          _StatTiles(profile: profile),
        ],
      ),
    );
  }
}

class _ProfileHeader extends StatelessWidget {
  const _ProfileHeader({required this.profile, required this.isOwn});

  final PlayerProfile profile;
  final bool isOwn;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return SurfaceCard(
      child: Column(
        children: [
          PlayerAvatar(
            name: profile.displayLabel,
            avatarKey: profile.avatarKey,
            radius: 40,
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            profile.displayLabel,
            textAlign: TextAlign.center,
            style: theme.textTheme.headlineMedium,
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            '@${profile.username}',
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall,
          ),
          if (isOwn) ...[
            const SizedBox(height: AppSpacing.md),
            Container(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.md,
                vertical: AppSpacing.xs,
              ),
              decoration: BoxDecoration(
                color: AppColors.primary.withValues(alpha: 0.18),
                borderRadius: BorderRadius.circular(AppRadii.sm),
              ),
              child: Text(
                'This is you',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: AppColors.onBackground,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

String _plural(int count, String singular, String plural) {
  return '$count ${count == 1 ? singular : plural}';
}

class _RecordCard extends StatelessWidget {
  const _RecordCard({required this.profile});

  final PlayerProfile profile;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return SurfaceCard(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Games played', style: theme.textTheme.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text('${profile.gamesPlayed}', style: theme.textTheme.headlineMedium),
          const SizedBox(height: AppSpacing.md),
          if (profile.gamesPlayed == 0)
            Text(
              'No completed games yet.',
              style: theme.textTheme.bodyMedium?.copyWith(
                color: AppColors.onSurfaceMuted,
              ),
            )
          else
            _ResultBar(
              wins: profile.wins,
              draws: profile.draws,
              losses: profile.losses,
            ),
        ],
      ),
    );
  }
}

/// A single bar split in proportion to wins, draws and losses. Purely a
/// picture of the three counts shown as numbers below it, so it is read to a
/// screen reader as one sentence rather than as three unlabelled colours.
class _ResultBar extends StatelessWidget {
  const _ResultBar({
    required this.wins,
    required this.draws,
    required this.losses,
  });

  final int wins;
  final int draws;
  final int losses;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label:
          '${_plural(wins, 'win', 'wins')}, '
          '${_plural(draws, 'draw', 'draws')}, '
          '${_plural(losses, 'loss', 'losses')}',
      child: ExcludeSemantics(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(AppRadii.sm),
          child: SizedBox(
            height: 12,
            child: Row(
              children: [
                if (wins > 0)
                  Expanded(
                    flex: wins,
                    child: const ColoredBox(color: AppColors.secondary),
                  ),
                if (draws > 0)
                  Expanded(
                    flex: draws,
                    child: const ColoredBox(color: AppColors.onSurfaceMuted),
                  ),
                if (losses > 0)
                  Expanded(
                    flex: losses,
                    child: const ColoredBox(color: AppColors.error),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _StatTiles extends StatelessWidget {
  const _StatTiles({required this.profile});

  final PlayerProfile profile;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        const spacing = AppSpacing.md;
        final width = constraints.maxWidth;
        // Three across when each tile can be at least ~96 wide; otherwise
        // one per row, so nothing is squeezed on a small phone or at a large
        // text size.
        final threeAcross = ((width - 2 * spacing) / 3).floorToDouble();
        // Large system text also goes one per row: three tiles across would
        // leave each one too narrow for its number and label.
        final largeText = MediaQuery.textScalerOf(context).scale(14) > 14 * 1.3;
        final tileWidth = !largeText && threeAcross >= 96 ? threeAcross : width;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: [
            SizedBox(
              width: tileWidth,
              child: _StatTile(
                label: 'Wins',
                spoken: _plural(profile.wins, 'win', 'wins'),
                value: profile.wins,
                color: AppColors.secondary,
              ),
            ),
            SizedBox(
              width: tileWidth,
              child: _StatTile(
                label: 'Draws',
                spoken: _plural(profile.draws, 'draw', 'draws'),
                value: profile.draws,
                color: AppColors.onSurfaceMuted,
              ),
            ),
            SizedBox(
              width: tileWidth,
              child: _StatTile(
                label: 'Losses',
                spoken: _plural(profile.losses, 'loss', 'losses'),
                value: profile.losses,
                color: AppColors.error,
              ),
            ),
          ],
        );
      },
    );
  }
}

class _StatTile extends StatelessWidget {
  const _StatTile({
    required this.label,
    required this.spoken,
    required this.value,
    required this.color,
  });

  final String label;
  final String spoken;
  final int value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Semantics(
      label: spoken,
      child: ExcludeSemantics(
        child: Container(
          padding: const EdgeInsets.all(AppSpacing.md),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(AppRadii.md),
            border: Border.all(color: color.withValues(alpha: 0.5)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  '$value',
                  style: theme.textTheme.headlineSmall?.copyWith(color: color),
                ),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(label, style: theme.textTheme.labelSmall),
            ],
          ),
        ),
      ),
    );
  }
}

/// The relationship action area on someone else's profile (Phase 14.7). It
/// shows only what fits [relationship], exactly as the server reported it;
/// for the player's own profile or a state the app does not recognise it
/// shows nothing at all. While an action runs ([busy]) every button is
/// disabled, so a second action cannot start.
class RelationshipActions extends StatelessWidget {
  const RelationshipActions({
    super.key,
    required this.relationship,
    required this.busy,
    required this.onAddFriend,
    required this.onCancelRequest,
    required this.onAccept,
    required this.onDecline,
    required this.onRemove,
    required this.onBlock,
    required this.onUnblock,
    required this.onChallenge,
  });

  final PlayerRelationship relationship;
  final bool busy;
  final VoidCallback onAddFriend;
  final VoidCallback onCancelRequest;
  final VoidCallback onAccept;
  final VoidCallback onDecline;
  final VoidCallback onRemove;
  final VoidCallback onBlock;
  final VoidCallback onUnblock;

  /// `null` when this screen has no challenge flow.
  final VoidCallback? onChallenge;

  @override
  Widget build(BuildContext context) {
    VoidCallback? enabled(VoidCallback? action) => busy ? null : action;

    final block = OutlinedButton.icon(
      key: const Key('profile-block'),
      onPressed: enabled(onBlock),
      icon: const Icon(Icons.block),
      label: const Text('Block'),
    );

    final (String? status, List<Widget> buttons) = switch (relationship.state) {
      PlayerRelationshipState.none => (
        null,
        [
          FilledButton.icon(
            key: const Key('profile-add-friend'),
            onPressed: enabled(onAddFriend),
            icon: const Icon(Icons.person_add_alt_1),
            label: const Text('Add friend'),
          ),
          block,
        ],
      ),
      PlayerRelationshipState.requestSent => (
        'Request sent',
        [
          OutlinedButton(
            key: const Key('profile-cancel-request'),
            onPressed: enabled(onCancelRequest),
            child: const Text('Cancel request'),
          ),
          block,
        ],
      ),
      PlayerRelationshipState.requestReceived => (
        'Wants to be your friend',
        [
          FilledButton(
            key: const Key('profile-accept-request'),
            onPressed: enabled(onAccept),
            child: const Text('Accept'),
          ),
          OutlinedButton(
            key: const Key('profile-decline-request'),
            onPressed: enabled(onDecline),
            child: const Text('Decline'),
          ),
          block,
        ],
      ),
      PlayerRelationshipState.friend => (
        'Friends',
        [
          if (onChallenge != null)
            FilledButton.icon(
              key: const Key('profile-challenge'),
              onPressed: enabled(onChallenge),
              icon: const Icon(Icons.sports_esports),
              label: const Text('Challenge'),
            ),
          OutlinedButton(
            key: const Key('profile-remove-friend'),
            onPressed: enabled(onRemove),
            child: const Text('Remove friend'),
          ),
          block,
        ],
      ),
      PlayerRelationshipState.blockedByYou => (
        'You blocked this player',
        [
          OutlinedButton(
            key: const Key('profile-unblock'),
            onPressed: enabled(onUnblock),
            child: const Text('Unblock'),
          ),
        ],
      ),
      PlayerRelationshipState.self ||
      PlayerRelationshipState.unknown => (null, const <Widget>[]),
    };

    if (buttons.isEmpty) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    return SurfaceCard(
      key: const Key('profile-actions'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (status != null || busy)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.sm),
              child: Row(
                children: [
                  if (status != null)
                    Expanded(
                      child: Text(
                        status,
                        key: const Key('profile-relationship-status'),
                        style: theme.textTheme.labelLarge,
                      ),
                    )
                  else
                    const Spacer(),
                  if (busy)
                    const SizedBox(
                      key: Key('profile-action-busy'),
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                ],
              ),
            ),
          Wrap(
            spacing: AppSpacing.sm,
            runSpacing: AppSpacing.sm,
            children: buttons,
          ),
        ],
      ),
    );
  }
}
