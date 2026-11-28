/// Mirrors the API's `FindTheMarbleView` (see
/// `apps/api/src/games/find-the-marble/find-the-marble.types.ts` and
/// ADR-029). The hider's cup for the round in progress reaches this app only
/// when the signed-in player is that hider. Nothing here decides a round.
const marbleCups = 3;
const marbleRegulationRoundsEach = 6;

class MarbleRoundInfo {
  const MarbleRoundInfo({
    required this.number,
    required this.seekerUserId,
    required this.hiderUserId,
    required this.hiddenCup,
    required this.guessedCup,
    required this.found,
  });

  factory MarbleRoundInfo.fromJson(Map<String, dynamic> json) {
    return MarbleRoundInfo(
      number: json['number'] as int,
      seekerUserId: json['seekerUserId'] as String,
      hiderUserId: json['hiderUserId'] as String,
      hiddenCup: json['hiddenCup'] as int,
      guessedCup: json['guessedCup'] as int,
      found: json['found'] as bool,
    );
  }

  final int number;
  final String seekerUserId;
  final String hiderUserId;
  final int hiddenCup;
  final int guessedCup;
  final bool found;
}

class FindTheMarbleView {
  const FindTheMarbleView({
    required this.playerOrder,
    required this.rounds,
    required this.points,
    required this.seekerUserId,
    required this.hiderUserId,
    required this.hiderHasChosen,
    required this.roundNumber,
    required this.inSuddenDeath,
    required this.pendingCup,
    required this.winnerUserId,
    required this.isDraw,
  });

  factory FindTheMarbleView.fromJson(Map<String, dynamic> json) {
    final order = (json['playerOrder'] as List).cast<String>();
    final points = (json['points'] as List).cast<int>();
    return FindTheMarbleView(
      playerOrder: [order[0], order[1]],
      rounds: (json['rounds'] as List)
          .cast<Map<String, dynamic>>()
          .map(MarbleRoundInfo.fromJson)
          .toList(),
      points: [points[0], points[1]],
      seekerUserId: json['seekerUserId'] as String?,
      hiderUserId: json['hiderUserId'] as String?,
      hiderHasChosen: json['hiderHasChosen'] as bool? ?? false,
      roundNumber: json['roundNumber'] as int? ?? 1,
      inSuddenDeath: json['inSuddenDeath'] as bool? ?? false,
      pendingCup: json['pendingCup'] as int?,
      winnerUserId: json['winnerUserId'] as String?,
      isDraw: json['isDraw'] as bool? ?? false,
    );
  }

  final List<String> playerOrder;
  final List<MarbleRoundInfo> rounds;
  final List<int> points;
  final String? seekerUserId;
  final String? hiderUserId;
  final bool hiderHasChosen;
  final int roundNumber;
  final bool inSuddenDeath;

  /// Only ever present for the hider who chose it.
  final int? pendingCup;
  final String? winnerUserId;
  final bool isDraw;

  int pointsFor(String userId) => points[playerOrder.indexOf(userId)];

  List<MarbleRoundInfo> roundsSoughtBy(String userId) =>
      rounds.where((r) => r.seekerUserId == userId).toList();

  /// Whose choice the server is waiting for, or `null` once finished.
  String? get awaitingUserId {
    if (seekerUserId == null) return null;
    return hiderHasChosen ? seekerUserId : hiderUserId;
  }

  String get roundLabel =>
      inSuddenDeath ? 'Sudden death, round $roundNumber' : 'Round $roundNumber';
}
