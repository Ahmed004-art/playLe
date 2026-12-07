import '../social/social_models.dart' show prettyGameName;

/// The other player in a notification, when the server names them.
class NotificationActor {
  const NotificationActor({
    required this.id,
    required this.username,
    this.displayName,
    this.avatarKey,
  });

  factory NotificationActor.fromJson(Map<String, dynamic> json) {
    return NotificationActor(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: json['displayName'] as String?,
      avatarKey: json['avatarKey'] as String?,
    );
  }

  final String id;
  final String username;
  final String? displayName;
  final String? avatarKey;

  String get label {
    final name = displayName?.trim();
    return name != null && name.isNotEmpty ? name : username;
  }
}

/// Mirrors the API's `InboxNotificationDto` (Phase 14.3 - ADR-033).
class AppNotification {
  const AppNotification({
    required this.id,
    required this.kind,
    required this.read,
    required this.createdAt,
    this.actor,
    this.matchId,
    this.challengeId,
    this.gameId,
    this.outcome,
  });

  factory AppNotification.fromJson(Map<String, dynamic> json) {
    final actor = json['actor'];
    return AppNotification(
      id: json['id'] as String,
      kind: json['kind'] as String,
      read: json['read'] as bool? ?? false,
      createdAt: DateTime.parse(json['createdAt'] as String),
      actor: actor is Map<String, dynamic>
          ? NotificationActor.fromJson(actor)
          : null,
      matchId: json['matchId'] as String?,
      challengeId: json['challengeId'] as String?,
      gameId: json['gameId'] as String?,
      outcome: json['outcome'] as String?,
    );
  }

  final String id;
  final String kind;
  final bool read;
  final DateTime createdAt;
  final NotificationActor? actor;
  final String? matchId;
  final String? challengeId;
  final String? gameId;

  /// MATCH_RESULT only: WON, LOST, DRAW or NO_RESULT.
  final String? outcome;

  AppNotification markedRead() => AppNotification(
    id: id,
    kind: kind,
    read: true,
    createdAt: createdAt,
    actor: actor,
    matchId: matchId,
    challengeId: challengeId,
    gameId: gameId,
    outcome: outcome,
  );

  String get _who => actor?.label ?? 'A player';
  String get _game => gameId == null ? 'a game' : prettyGameName(gameId!);

  /// One line describing what happened.
  String get message => switch (kind) {
    'FRIEND_REQUEST_RECEIVED' => '$_who sent you a friend request',
    'FRIEND_REQUEST_ACCEPTED' => '$_who accepted your friend request',
    'CHALLENGE_RECEIVED' => '$_who challenged you to $_game',
    'CHALLENGE_ACCEPTED' => '$_who accepted your challenge: $_game is ready',
    'MATCH_FOUND' =>
      actor == null
          ? 'Match found: $_game'
          : 'Match found: $_game against $_who',
    'MATCH_RESULT' => switch (outcome) {
      'WON' => 'You won your $_game match',
      'LOST' => 'You lost your $_game match',
      'DRAW' => 'Your $_game match was a draw',
      _ => 'Your $_game match ended with no result',
    },
    _ => 'You have a new notification',
  };

  /// Where tapping it should go, or `null`.
  String? get route => switch (kind) {
    // Phase 14.7: a new request opens the Requests tab, where it can be
    // answered; an accepted one opens the friend list.
    'FRIEND_REQUEST_RECEIVED' => '/friends?tab=requests',
    'FRIEND_REQUEST_ACCEPTED' => '/friends?tab=friends',
    'CHALLENGE_RECEIVED' when gameId != null =>
      '/games/$gameId?name=${Uri.encodeQueryComponent(prettyGameName(gameId!))}',
    'CHALLENGE_ACCEPTED' ||
    'MATCH_FOUND' ||
    'MATCH_RESULT' when matchId != null => '/matches/$matchId',
    _ => null,
  };
}

class NotificationPage {
  const NotificationPage({required this.items, required this.nextCursor});

  factory NotificationPage.fromJson(Map<String, dynamic> json) {
    return NotificationPage(
      items: (json['items'] as List)
          .cast<Map<String, dynamic>>()
          .map(AppNotification.fromJson)
          .toList(),
      nextCursor: json['nextCursor'] as String?,
    );
  }

  final List<AppNotification> items;
  final String? nextCursor;
}
