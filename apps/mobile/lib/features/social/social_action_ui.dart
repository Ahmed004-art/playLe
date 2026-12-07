import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/games/game_models.dart';
import '../../core/social/social_actions.dart';
import '../../core/theme/app_spacing.dart';

/// The confirmations, result messages and challenge game picker shared by the
/// Friends screen and a player's profile (Phase 14.7), so both ask and answer
/// in exactly the same words.

/// Asks before removing a friend. Returns whether the player confirmed.
Future<bool> confirmRemoveFriend(BuildContext context, String name) {
  return _confirm(
    context,
    title: 'Remove $name?',
    message: 'You will no longer be friends. You can send a new request later.',
    confirmLabel: 'Remove',
  );
}

/// Asks before blocking a player. Returns whether the player confirmed.
Future<bool> confirmBlockPlayer(BuildContext context, String name) {
  return _confirm(
    context,
    title: 'Block $name?',
    message:
        'You will no longer be friends, any pending requests and challenges '
        'between you are cancelled, and neither of you can challenge the '
        'other. Unblocking later does not restore them.',
    confirmLabel: 'Block',
  );
}

Future<bool> _confirm(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
}) async {
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}

/// Tells the player what the server said about an action. After a challenge
/// ([challengedGame]) the message offers to open that game's lobby; after an
/// expired session it offers to sign in again. Returns whether it succeeded.
bool showSocialActionResult(
  BuildContext context,
  SocialActionResult result, {
  required VoidCallback onSignIn,
  GameInfo? challengedGame,
}) {
  final messenger = ScaffoldMessenger.of(context);
  final router = GoRouter.of(context);
  switch (result) {
    case SocialActionSuccess(message: final message):
      messenger.showSnackBar(
        SnackBar(
          content: Text(message),
          action: challengedGame == null
              ? null
              : SnackBarAction(
                  label: 'Open lobby',
                  onPressed: () => router.push(
                    '/games/${challengedGame.id}'
                    '?name=${Uri.encodeQueryComponent(challengedGame.displayName)}',
                  ),
                ),
        ),
      );
      return true;
    case SocialActionFailure(
      message: final message,
      sessionExpired: final expired,
    ):
      messenger.showSnackBar(
        SnackBar(
          content: Text(message),
          action: expired
              ? SnackBarAction(label: 'Sign in again', onPressed: onSignIn)
              : null,
        ),
      );
      return false;
    case SocialActionBusy():
      return false;
  }
}

/// Opens the challenge game picker for [playerName]; returns the chosen game,
/// or `null` if the player closed it.
Future<GameInfo?> pickChallengeGame(
  BuildContext context, {
  required String playerName,
  required Future<GamesLoadResult> Function() loadGames,
}) {
  return showModalBottomSheet<GameInfo>(
    context: context,
    isScrollControlled: true,
    builder: (context) =>
        ChallengeGamePickerSheet(playerName: playerName, loadGames: loadGames),
  );
}

/// The free-play challenge game picker (Phase 12 PR 5).
class ChallengeGamePickerSheet extends StatefulWidget {
  const ChallengeGamePickerSheet({
    super.key,
    required this.playerName,
    required this.loadGames,
  });

  final String playerName;
  final Future<GamesLoadResult> Function() loadGames;

  @override
  State<ChallengeGamePickerSheet> createState() =>
      _ChallengeGamePickerSheetState();
}

class _ChallengeGamePickerSheetState extends State<ChallengeGamePickerSheet> {
  late Future<GamesLoadResult> _games;

  @override
  void initState() {
    super.initState();
    _games = widget.loadGames();
  }

  void _retry() {
    setState(() => _games = widget.loadGames());
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Challenge ${widget.playerName}',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              'Choose a game. This is a free-play challenge.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: AppSpacing.md),
            FutureBuilder<GamesLoadResult>(
              future: _games,
              builder: (context, snapshot) {
                final result = snapshot.data;
                if (result == null) {
                  return const Padding(
                    padding: EdgeInsets.all(AppSpacing.lg),
                    child: Center(child: CircularProgressIndicator()),
                  );
                }
                final error = result.error;
                if (error != null) {
                  return Column(
                    children: [
                      Text(error, textAlign: TextAlign.center),
                      const SizedBox(height: AppSpacing.sm),
                      if (!result.sessionExpired)
                        OutlinedButton(
                          onPressed: _retry,
                          child: const Text('Retry'),
                        ),
                    ],
                  );
                }
                if (result.games.isEmpty) {
                  return const Text('No games are available right now.');
                }
                return Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    children: [
                      for (final game in result.games)
                        ListTile(
                          leading: const Icon(Icons.sports_esports),
                          title: Text(game.displayName),
                          subtitle: const Text('Free play'),
                          onTap: () => Navigator.of(context).pop(game),
                        ),
                    ],
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
