import 'package:flutter/foundation.dart';

import '../errors/app_exception.dart';
import '../games/game_models.dart';
import '../games/games_repository.dart';
import '../logging/app_logger.dart';
import 'player_profile_state.dart';
import 'social_actions.dart';
import 'social_errors.dart';
import 'social_models.dart';
import 'social_repository.dart';

/// Shown when an action failed because the relationship had already changed:
/// the profile is re-fetched, so what the player now sees is the server's
/// current state. Used for a 404, and for a 409 only when the refreshed
/// profile shows a different relationship (otherwise the 409 is a real
/// refusal - a friend or pending-request limit - and its reason is shown).
const String profileChangedMessage = 'This changed - refreshed.';

/// Owns one player's profile for one screen. Created per profile screen (it is
/// bound to a [userId]) and disposed with it.
///
/// - **No duplicate requests:** [load] does nothing while a request is already
///   in flight, so a rebuild, a double tap on Retry, or a repeated
///   `initState` can never double-fetch.
/// - **Safe on dispose:** a response that arrives after [dispose] is dropped
///   and never touches the (dead) notifier.
/// - **No pointless requests:** an id that is not a valid user id is "not
///   found" immediately, without asking the server.
///
/// **Relationship actions (Phase 14.7 - ADR-037).** Add friend, cancel,
/// accept, decline, remove, block, unblock and challenge act on the
/// relationship the server reported with the profile, through the existing
/// friends, blocks and challenge endpoints:
/// - **One at a time:** while one is in flight ([isActing]) every other is
///   ignored ([SocialActionBusy]).
/// - **The server stays the authority:** after every action, whether it
///   succeeded or failed, the profile is re-fetched, so the screen shows the
///   relationship the server now reports rather than a local guess.
/// - **Stale state:** a 404 means the relationship had already changed; the
///   answer is [profileChangedMessage] and the refreshed profile. A 409 is
///   stale only if the refreshed relationship differs from the one acted on;
///   if it is unchanged the 409 was a refusal (a friend-list or pending-request
///   limit, for example) and the server's own reason is shown instead.
/// - **Fails closed:** an action that does not fit the current relationship
///   (including an unknown one) is not sent.
class PlayerProfileController extends ChangeNotifier {
  PlayerProfileController(
    this._repository, {
    required this.userId,
    GamesRepository? gamesRepository,
    this._createChallenge,
  }) : _games = gamesRepository;

  final SocialRepository _repository;
  final GamesRepository? _games;
  final CreateChallenge? _createChallenge;
  final String userId;

  PlayerProfileState _state = const PlayerProfileLoading();
  PlayerProfileState get state => _state;

  bool _loading = false;
  bool _acting = false;
  bool _disposed = false;

  /// An action is in flight; the screen disables every action button.
  bool get isActing => _acting;

  /// Whether this profile can offer a challenge (the screen was given the
  /// challenge flow). It is still offered only to a friend.
  bool get canChallenge => _games != null && _createChallenge != null;

  Future<void> load() async {
    if (_loading) {
      return;
    }
    if (!isValidUserId(userId)) {
      _setState(const PlayerProfileNotFound());
      return;
    }

    _loading = true;
    _setState(const PlayerProfileLoading());
    try {
      await _fetch();
    } finally {
      _loading = false;
    }
  }

  /// Re-fetches the profile without showing the loading spinner again.
  Future<void> refresh() async {
    if (_loading || !isValidUserId(userId)) {
      return;
    }
    _loading = true;
    try {
      await _fetch();
    } finally {
      _loading = false;
    }
  }

  Future<void> _fetch() async {
    try {
      final profile = await _repository.getProfile(userId);
      _setState(PlayerProfileLoaded(profile));
    } catch (e) {
      AppLogger.instance.warning('Failed to load profile: $e');
      switch (classifyFailure(e)) {
        case SocialFailureKind.unauthorized:
          _setState(const PlayerProfileUnauthorized());
        case SocialFailureKind.notFound:
          _setState(const PlayerProfileNotFound());
        case SocialFailureKind.other:
          _setState(PlayerProfileError(friendlyFailureMessage(e)));
      }
    }
  }

  // ---- relationship actions -------------------------------------------------

  Future<SocialActionResult> sendFriendRequest() =>
      _act({PlayerRelationshipState.none}, (profile, _) async {
        final request = await _repository.sendFriendRequest(userId);
        return request.isAccepted
            ? 'You and ${profile.displayLabel} are now friends.'
            : 'Friend request sent to ${profile.displayLabel}.';
      });

  Future<SocialActionResult> cancelFriendRequest() =>
      _act({PlayerRelationshipState.requestSent}, (profile, requestId) async {
        await _repository.cancelFriendRequest(requestId!);
        return 'Request to ${profile.displayLabel} cancelled.';
      });

  Future<SocialActionResult> acceptFriendRequest() => _act(
    {PlayerRelationshipState.requestReceived},
    (profile, requestId) async {
      await _repository.acceptFriendRequest(requestId!);
      return 'You and ${profile.displayLabel} are now friends.';
    },
  );

  Future<SocialActionResult> declineFriendRequest() => _act(
    {PlayerRelationshipState.requestReceived},
    (profile, requestId) async {
      await _repository.declineFriendRequest(requestId!);
      return 'Request from ${profile.displayLabel} declined.';
    },
  );

  Future<SocialActionResult> removeFriend() =>
      _act({PlayerRelationshipState.friend}, (profile, _) async {
        await _repository.removeFriend(userId);
        return '${profile.displayLabel} removed from your friends.';
      });

  Future<SocialActionResult> blockPlayer() => _act(
    {
      PlayerRelationshipState.none,
      PlayerRelationshipState.requestSent,
      PlayerRelationshipState.requestReceived,
      PlayerRelationshipState.friend,
    },
    (profile, _) async {
      await _repository.blockPlayer(userId);
      return '${profile.displayLabel} is blocked.';
    },
  );

  Future<SocialActionResult> unblockPlayer() =>
      _act({PlayerRelationshipState.blockedByYou}, (profile, _) async {
        await _repository.unblockPlayer(userId);
        return '${profile.displayLabel} is unblocked. Friendships and requests '
            'are not restored.';
      });

  /// The games a challenge can be sent for.
  Future<GamesLoadResult> loadChallengeGamesForPicker() {
    final games = _games;
    if (games == null) {
      return Future.value(
        const GamesLoadResult(error: 'Challenges are not available here.'),
      );
    }
    return loadChallengeGames(games);
  }

  /// Sends a free-play challenge to this friend through the existing
  /// challenge flow. Its refusals are the challenge flow's own messages.
  Future<SocialActionResult> challenge(GameInfo game) {
    final createChallenge = _createChallenge;
    if (createChallenge == null) {
      return Future.value(const SocialActionBusy());
    }
    return _act({PlayerRelationshipState.friend}, (profile, _) async {
      await createChallenge(game.id, userId);
      return challengeSentMessage(profile.displayLabel, game);
    }, failureMessage: challengeFailureMessage);
  }

  /// Runs one action against the loaded profile, if its relationship is one
  /// of [allowed], then re-fetches the profile whatever the outcome.
  Future<SocialActionResult> _act(
    Set<PlayerRelationshipState> allowed,
    Future<String> Function(PlayerProfile profile, String? requestId) action, {
    String Function(Object error)? failureMessage,
  }) async {
    final current = _state;
    if (_acting ||
        _loading ||
        current is! PlayerProfileLoaded ||
        !allowed.contains(current.profile.relationship.state)) {
      return const SocialActionBusy();
    }
    final profile = current.profile;
    _acting = true;
    _notify();
    String? message;
    Object? error;
    try {
      message = await action(profile, profile.relationship.requestId);
    } catch (e) {
      AppLogger.instance.warning('Profile action failed: $e');
      error = e;
    }
    try {
      // Whatever happened, show what the server now reports.
      await refresh();
    } finally {
      _acting = false;
      _notify();
    }
    if (error == null) {
      return SocialActionSuccess(message!);
    }
    return _failure(error, profile.relationship, failureMessage);
  }

  /// What to tell the player about a failed action, decided after the
  /// profile has been re-fetched.
  SocialActionFailure _failure(
    Object error,
    PlayerRelationship actedOn,
    String Function(Object error)? failureMessage,
  ) {
    final kind = classifyFailure(error);
    if (kind == SocialFailureKind.unauthorized) {
      return const SocialActionFailure(
        socialSessionExpiredMessage,
        sessionExpired: true,
      );
    }
    if (failureMessage != null) {
      return SocialActionFailure(failureMessage(error));
    }
    if (kind == SocialFailureKind.notFound) {
      return const SocialActionFailure(profileChangedMessage);
    }
    if (_isConflict(error) && _relationshipChangedFrom(actedOn)) {
      return const SocialActionFailure(profileChangedMessage);
    }
    // A refusal (e.g. "Your friend list is full (limit 200)") or any other
    // failure: the server's own reason, or a friendly one.
    return SocialActionFailure(friendlyFailureMessage(error));
  }

  /// Whether the re-fetched profile shows a relationship other than
  /// [actedOn], or the player can no longer be seen at all.
  bool _relationshipChangedFrom(PlayerRelationship actedOn) {
    final now = _state;
    if (now is PlayerProfileLoaded) {
      return now.profile.relationship != actedOn;
    }
    return now is PlayerProfileNotFound;
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  void _notify() {
    if (!_disposed) {
      notifyListeners();
    }
  }

  void _setState(PlayerProfileState next) {
    if (_disposed) {
      return;
    }
    _state = next;
    notifyListeners();
  }
}

bool _isConflict(Object error) =>
    error is NetworkException && error.statusCode == 409;
