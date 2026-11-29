import 'package:flutter/widgets.dart';

import '../../reports/report_repository.dart';

/// A player in the current match who can be reported.
class ReportablePlayer {
  const ReportablePlayer({required this.userId, required this.label});

  final String userId;

  /// Their name as the server gave it, or a neutral placeholder.
  final String label;
}

/// Makes "report a player" available inside a match (Phase 14.5 - ADR-035).
///
/// `MatchScreen` wraps whichever game screen it shows in this scope, and the
/// shared `MatchStatusBar` - which every game already shows - offers a report
/// button when it finds one. So every game gets the same report entry point
/// without any game screen changing, and a status bar outside a scope (tests,
/// previews) looks exactly as before.
class MatchReportScope extends InheritedWidget {
  const MatchReportScope({
    super.key,
    required this.matchId,
    required this.players,
    required this.repository,
    required super.child,
  });

  final String matchId;

  /// The other players in the match (never the viewer).
  final List<ReportablePlayer> players;
  final ReportRepository repository;

  static MatchReportScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<MatchReportScope>();

  @override
  bool updateShouldNotify(MatchReportScope oldWidget) =>
      matchId != oldWidget.matchId ||
      repository != oldWidget.repository ||
      players.length != oldWidget.players.length ||
      Iterable<int>.generate(players.length).any(
        (i) =>
            players[i].userId != oldWidget.players[i].userId ||
            players[i].label != oldWidget.players[i].label,
      );
}
