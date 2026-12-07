import '../challenges/challenge_models.dart';
import '../errors/app_exception.dart';
import '../games/game_models.dart';
import '../games/games_repository.dart';
import 'social_errors.dart';

/// What the Friends screen and a player's profile share when a player acts on
/// someone else: the outcome of an action, and the free-play challenge flow
/// (Phase 12 PR 5; reused by the profile in Phase 14.7).

/// The result of a user action (send, accept, block, challenge, ...). The UI
/// shows [SocialActionSuccess] only after the server confirmed the change.
sealed class SocialActionResult {
  const SocialActionResult();
}

class SocialActionSuccess extends SocialActionResult {
  const SocialActionSuccess(this.message);
  final String message;
}

class SocialActionFailure extends SocialActionResult {
  const SocialActionFailure(this.message, {this.sessionExpired = false});

  final String message;

  /// The failure was a 401: the session is no longer valid.
  final bool sessionExpired;
}

/// The same action was already in progress, so this tap did nothing.
class SocialActionBusy extends SocialActionResult {
  const SocialActionBusy();
}

const String socialSessionExpiredMessage =
    'Your session has expired. Please sign in again.';

/// The games a challenge can be sent for, or why they could not be loaded.
class GamesLoadResult {
  const GamesLoadResult({
    this.games = const [],
    this.error,
    this.sessionExpired = false,
  });

  final List<GameInfo> games;
  final String? error;
  final bool sessionExpired;
}

/// Creates a free-play challenge to [opponentUserId] for [gameId] through the
/// app's existing challenge flow (`ChallengesController.challengeByUserId`).
typedef CreateChallenge =
    Future<ChallengeInfo> Function(String gameId, String opponentUserId);

/// Loads the games a challenge can be sent for.
Future<GamesLoadResult> loadChallengeGames(GamesRepository games) async {
  try {
    return GamesLoadResult(games: await games.listGames());
  } catch (e) {
    if (classifyFailure(e) == SocialFailureKind.unauthorized) {
      return const GamesLoadResult(
        error: socialSessionExpiredMessage,
        sessionExpired: true,
      );
    }
    return GamesLoadResult(error: friendlyFailureMessage(e));
  }
}

/// What to say after a challenge was sent.
String challengeSentMessage(String playerName, GameInfo game) =>
    'Challenge sent to $playerName for ${game.displayName}. '
    'They can accept it from that game\'s lobby.';

/// Why a challenge was refused. The server decides (blocks, an unavailable
/// player, a match already in progress, a duplicate challenge) and its reason
/// is shown as it is; a 404 means the player is not available to challenge.
String challengeFailureMessage(Object error) {
  if (error is NetworkException && error.statusCode == 404) {
    return 'That player is unavailable right now.';
  }
  return friendlyFailureMessage(error);
}
