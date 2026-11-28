/// Mirrors the API's `PenaltyShootoutView` (see
/// `apps/api/src/games/penalty-shootout/penalty-shootout.types.ts` and
/// ADR-027). The server sends each player only what they may see: the
/// goalkeeper's choice for the kick in progress reaches this app only when the
/// signed-in player is that goalkeeper. Nothing here decides a kick.
const penaltyDirections = ['LEFT', 'CENTER', 'RIGHT'];

/// Kicks each before sudden death, and sudden-death pairs before a draw.
const penaltyRegulationKicksEach = 5;
const penaltyMaxSuddenDeathPairs = 5;

String penaltyDirectionLabel(String direction) => switch (direction) {
  'LEFT' => 'Left',
  'CENTER' => 'Centre',
  'RIGHT' => 'Right',
  _ => direction,
};

class PenaltyKickInfo {
  const PenaltyKickInfo({
    required this.number,
    required this.kickerUserId,
    required this.keeperUserId,
    required this.shot,
    required this.dive,
    required this.scored,
  });

  factory PenaltyKickInfo.fromJson(Map<String, dynamic> json) {
    return PenaltyKickInfo(
      number: json['number'] as int,
      kickerUserId: json['kickerUserId'] as String,
      keeperUserId: json['keeperUserId'] as String,
      shot: json['shot'] as String,
      dive: json['dive'] as String,
      scored: json['scored'] as bool,
    );
  }

  final int number;
  final String kickerUserId;
  final String keeperUserId;
  final String shot;
  final String dive;
  final bool scored;
}

class PenaltyShootoutView {
  const PenaltyShootoutView({
    required this.playerOrder,
    required this.kicks,
    required this.goals,
    required this.kickerUserId,
    required this.keeperUserId,
    required this.keeperHasChosen,
    required this.pendingDive,
    required this.winnerUserId,
    required this.isDraw,
  });

  factory PenaltyShootoutView.fromJson(Map<String, dynamic> json) {
    final order = (json['playerOrder'] as List).cast<String>();
    final goals = (json['goals'] as List).cast<int>();
    return PenaltyShootoutView(
      playerOrder: [order[0], order[1]],
      kicks: (json['kicks'] as List)
          .cast<Map<String, dynamic>>()
          .map(PenaltyKickInfo.fromJson)
          .toList(),
      goals: [goals[0], goals[1]],
      kickerUserId: json['kickerUserId'] as String?,
      keeperUserId: json['keeperUserId'] as String?,
      keeperHasChosen: json['keeperHasChosen'] as bool? ?? false,
      pendingDive: json['pendingDive'] as String?,
      winnerUserId: json['winnerUserId'] as String?,
      isDraw: json['isDraw'] as bool? ?? false,
    );
  }

  final List<String> playerOrder;
  final List<PenaltyKickInfo> kicks;
  final List<int> goals;

  /// Roles for the kick in progress; `null` once the match is over.
  final String? kickerUserId;
  final String? keeperUserId;
  final bool keeperHasChosen;

  /// Only ever present for the goalkeeper who chose it.
  final String? pendingDive;
  final String? winnerUserId;
  final bool isDraw;

  int goalsFor(String userId) => goals[playerOrder.indexOf(userId)];

  List<PenaltyKickInfo> kicksBy(String userId) =>
      kicks.where((k) => k.kickerUserId == userId).toList();

  /// The 1-based number of the kick in progress.
  int get kickNumber => kicks.length + 1;

  bool get inSuddenDeath => kicks.length >= penaltyRegulationKicksEach * 2;

  /// Whose choice the server is waiting for, or `null` once finished.
  String? get awaitingUserId {
    if (kickerUserId == null) return null;
    return keeperHasChosen ? kickerUserId : keeperUserId;
  }
}
