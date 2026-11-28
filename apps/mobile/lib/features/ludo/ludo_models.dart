import 'package:flutter/material.dart';

/// Mirrors the API's `LudoView` (see `apps/api/src/games/ludo/ludo.types.ts`
/// and ADR-030). Purely for display: the server rolls every die and decides
/// every move; nothing here decides anything.
const ludoYard = -1;
const ludoHome = 56;
const ludoLastTrack = 50;
const ludoTokensPerPlayer = 4;

/// Absolute track squares where no capture can happen (mirrors the API).
const ludoSafeSquares = {0, 8, 13, 21, 26, 34, 39, 47};

const ludoSeatNames = ['Red', 'Green', 'Yellow', 'Blue'];
const ludoSeatColors = [
  Color(0xFFE53935),
  Color(0xFF43A047),
  Color(0xFFFDD835),
  Color(0xFF1E88E5),
];

int ludoTrackSquare(int seat, int progress) => (seat * 13 + progress) % 52;

/// The 52 track squares as (row, column) on a 15 x 15 board, clockwise from
/// seat 0's start square.
const List<(int, int)> ludoTrack = [
  (6, 1), (6, 2), (6, 3), (6, 4), (6, 5), //
  (5, 6), (4, 6), (3, 6), (2, 6), (1, 6), (0, 6), //
  (0, 7), //
  (0, 8), (1, 8), (2, 8), (3, 8), (4, 8), (5, 8), //
  (6, 9), (6, 10), (6, 11), (6, 12), (6, 13), (6, 14), //
  (7, 14), //
  (8, 14), (8, 13), (8, 12), (8, 11), (8, 10), (8, 9), //
  (9, 8), (10, 8), (11, 8), (12, 8), (13, 8), (14, 8), //
  (14, 7), //
  (14, 6), (13, 6), (12, 6), (11, 6), (10, 6), (9, 6), //
  (8, 5), (8, 4), (8, 3), (8, 2), (8, 1), (8, 0), //
  (7, 0), (6, 0),
];

/// Each seat's home column (progress 51-55), outside in.
const List<List<(int, int)>> ludoHomeColumns = [
  [(7, 1), (7, 2), (7, 3), (7, 4), (7, 5)],
  [(1, 7), (2, 7), (3, 7), (4, 7), (5, 7)],
  [(7, 13), (7, 12), (7, 11), (7, 10), (7, 9)],
  [(13, 7), (12, 7), (11, 7), (10, 7), (9, 7)],
];

/// The top-left cell of each seat's 6 x 6 yard.
const List<(int, int)> ludoYardOrigins = [(0, 0), (0, 9), (9, 9), (9, 0)];

/// Where each seat's finished tokens sit, in the centre.
const List<(int, int)> ludoHomeCells = [(7, 6), (6, 7), (7, 8), (8, 7)];

/// The centre of a token, in cell units (row, column), before stacking.
Offset ludoTokenCenter(int seat, int token, int progress) {
  if (progress == ludoYard) {
    final (r, c) = ludoYardOrigins[seat];
    final dr = token < 2 ? 2.0 : 4.0;
    final dc = token.isEven ? 2.0 : 4.0;
    return Offset(c + dc, r + dr);
  }
  final (int, int) cell;
  if (progress <= ludoLastTrack) {
    cell = ludoTrack[ludoTrackSquare(seat, progress)];
  } else if (progress < ludoHome) {
    cell = ludoHomeColumns[seat][progress - ludoLastTrack - 1];
  } else {
    cell = ludoHomeCells[seat];
  }
  return Offset(cell.$2 + 0.5, cell.$1 + 0.5);
}

/// Where a token is, in words, for screen readers and choices.
String ludoPlaceName(int progress) {
  if (progress == ludoYard) return 'in the yard';
  if (progress == ludoHome) return 'home';
  if (progress > ludoLastTrack) {
    return 'in the home column, ${ludoHome - progress} from home';
  }
  return '${ludoHome - progress} squares from home';
}

class LudoPlayerInfo {
  const LudoPlayerInfo({
    required this.userId,
    required this.seat,
    required this.tokens,
    required this.eliminated,
  });

  factory LudoPlayerInfo.fromJson(Map<String, dynamic> json) {
    return LudoPlayerInfo(
      userId: json['userId'] as String,
      seat: json['seat'] as int,
      tokens: (json['tokens'] as List).cast<int>(),
      eliminated: json['eliminated'] as bool? ?? false,
    );
  }

  final String userId;
  final int seat;
  final List<int> tokens;
  final bool eliminated;

  int get tokensHome => tokens.where((t) => t == ludoHome).length;
  String get colorName => ludoSeatNames[seat];
  Color get color => ludoSeatColors[seat];
}

class LudoEventInfo {
  const LudoEventInfo({
    required this.kind,
    required this.userId,
    this.value,
    this.token,
    this.to,
    this.captured = 0,
    this.auto = false,
  });

  factory LudoEventInfo.fromJson(Map<String, dynamic> json) {
    return LudoEventInfo(
      kind: json['kind'] as String,
      userId: json['userId'] as String,
      value: json['value'] as int?,
      token: json['token'] as int?,
      to: json['to'] as int?,
      captured: (json['captured'] as List?)?.length ?? 0,
      auto: json['auto'] as bool? ?? false,
    );
  }

  final String kind;
  final String userId;
  final int? value;
  final int? token;
  final int? to;
  final int captured;
  final bool auto;
}

class LudoView {
  const LudoView({
    required this.players,
    required this.phase,
    required this.dice,
    required this.events,
    required this.currentTurnUserId,
    required this.legalTokens,
    required this.winnerUserId,
  });

  factory LudoView.fromJson(Map<String, dynamic> json) {
    return LudoView(
      players: (json['players'] as List)
          .cast<Map<String, dynamic>>()
          .map(LudoPlayerInfo.fromJson)
          .toList(),
      phase: json['phase'] as String? ?? 'ROLL',
      dice: json['dice'] as int?,
      events: ((json['events'] as List?) ?? const [])
          .cast<Map<String, dynamic>>()
          .map(LudoEventInfo.fromJson)
          .toList(),
      currentTurnUserId: json['currentTurnUserId'] as String?,
      legalTokens: ((json['legalTokens'] as List?) ?? const []).cast<int>(),
      winnerUserId: json['winnerUserId'] as String?,
    );
  }

  final List<LudoPlayerInfo> players;
  final String phase;
  final int? dice;
  final List<LudoEventInfo> events;
  final String? currentTurnUserId;
  final List<int> legalTokens;
  final String? winnerUserId;

  LudoPlayerInfo? player(String userId) {
    for (final p in players) {
      if (p.userId == userId) return p;
    }
    return null;
  }

  /// The most recent roll, if any.
  int? get lastRoll {
    for (final e in events.reversed) {
      if (e.kind == 'ROLL') return e.value;
    }
    return null;
  }
}
