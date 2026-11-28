/// Mirrors the API's `IceHockeyView` (see
/// `apps/api/src/games/ice-hockey/ice-hockey.types.ts` and ADR-028). The
/// defender's goalie position for the attack in progress reaches this app only
/// when the signed-in player is that defender. Nothing here decides an attack.
const iceHockeyLanes = 5;
const iceHockeyGoaliePositions = iceHockeyLanes - 1;
const iceHockeyPeriods = 3;
const iceHockeyRegulationAttacksEach = 6;

/// The two lanes goalie position [goalie] (1-4) covers.
List<int> iceHockeyCoveredLanes(int goalie) => [goalie, goalie + 1];

class IceHockeyAttackInfo {
  const IceHockeyAttackInfo({
    required this.number,
    required this.period,
    required this.attackerUserId,
    required this.defenderUserId,
    required this.lane,
    required this.goalie,
    required this.scored,
  });

  factory IceHockeyAttackInfo.fromJson(Map<String, dynamic> json) {
    return IceHockeyAttackInfo(
      number: json['number'] as int,
      period: json['period'] as int,
      attackerUserId: json['attackerUserId'] as String,
      defenderUserId: json['defenderUserId'] as String,
      lane: json['lane'] as int,
      goalie: json['goalie'] as int,
      scored: json['scored'] as bool,
    );
  }

  final int number;
  final int period;
  final String attackerUserId;
  final String defenderUserId;
  final int lane;
  final int goalie;
  final bool scored;
}

class IceHockeyView {
  const IceHockeyView({
    required this.playerOrder,
    required this.attacks,
    required this.goals,
    required this.attackerUserId,
    required this.defenderUserId,
    required this.defenderHasChosen,
    required this.period,
    required this.inOvertime,
    required this.pendingGoalie,
    required this.winnerUserId,
    required this.isDraw,
  });

  factory IceHockeyView.fromJson(Map<String, dynamic> json) {
    final order = (json['playerOrder'] as List).cast<String>();
    final goals = (json['goals'] as List).cast<int>();
    return IceHockeyView(
      playerOrder: [order[0], order[1]],
      attacks: (json['attacks'] as List)
          .cast<Map<String, dynamic>>()
          .map(IceHockeyAttackInfo.fromJson)
          .toList(),
      goals: [goals[0], goals[1]],
      attackerUserId: json['attackerUserId'] as String?,
      defenderUserId: json['defenderUserId'] as String?,
      defenderHasChosen: json['defenderHasChosen'] as bool? ?? false,
      period: json['period'] as int? ?? 1,
      inOvertime: json['inOvertime'] as bool? ?? false,
      pendingGoalie: json['pendingGoalie'] as int?,
      winnerUserId: json['winnerUserId'] as String?,
      isDraw: json['isDraw'] as bool? ?? false,
    );
  }

  final List<String> playerOrder;
  final List<IceHockeyAttackInfo> attacks;
  final List<int> goals;
  final String? attackerUserId;
  final String? defenderUserId;
  final bool defenderHasChosen;
  final int period;
  final bool inOvertime;

  /// Only ever present for the defender who chose it.
  final int? pendingGoalie;
  final String? winnerUserId;
  final bool isDraw;

  int goalsFor(String userId) => goals[playerOrder.indexOf(userId)];

  List<IceHockeyAttackInfo> attacksBy(String userId) =>
      attacks.where((a) => a.attackerUserId == userId).toList();

  int get attackNumber => attacks.length + 1;

  /// Whose choice the server is waiting for, or `null` once finished.
  String? get awaitingUserId {
    if (attackerUserId == null) return null;
    return defenderHasChosen ? attackerUserId : defenderUserId;
  }

  String get periodLabel => inOvertime ? 'Overtime' : 'Period $period';
}
