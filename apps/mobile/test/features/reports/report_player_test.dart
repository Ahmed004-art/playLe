import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match/widgets/match_report_scope.dart';
import 'package:playle_mobile/core/match/widgets/match_status_bar.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/core/reports/report_player_sheet.dart';
import 'package:playle_mobile/core/reports/report_repository.dart';
import 'package:playle_mobile/core/theme/app_theme.dart';
import 'package:playle_mobile/features/social/player_profile_screen.dart';
import 'package:playle_mobile/features/tic_tac_toe/tic_tac_toe_screen.dart';

import '../../core/social/fake_social_repository.dart';
import '../social/social_test_support.dart';

// Review M1 characters, spelled by code point (VS16 is invisible).
final String _heart = String.fromCharCode(0x2764);
final String _heartEmoji = String.fromCharCodes([0x2764, 0xfe0f]);
final String _grin = String.fromCharCodes([0x1f600]);

class ReportSubmission {
  const ReportSubmission(
    this.reportedUserId,
    this.reason,
    this.description,
    this.matchId,
  );
  final String reportedUserId;
  final ReportReason reason;
  final String? description;
  final String? matchId;
}

class FakeReportRepository implements ReportRepository {
  final List<ReportSubmission> submissions = [];
  Object? error;

  /// When set, each submission waits for it.
  Completer<void>? gate;

  @override
  Future<void> submit({
    required String reportedUserId,
    required ReportReason reason,
    String? description,
    String? matchId,
  }) async {
    submissions.add(
      ReportSubmission(reportedUserId, reason, description, matchId),
    );
    final g = gate;
    if (g != null) await g.future;
    final e = error;
    if (e != null) throw e;
  }
}

/// A page with one button that opens the report flow, as the app does.
Widget _host(FakeReportRepository repo, {String? matchId}) {
  return MaterialApp(
    theme: AppTheme.dark,
    home: Scaffold(
      body: Builder(
        builder: (context) => Center(
          child: TextButton(
            onPressed: () => reportPlayer(
              context,
              repository: repo,
              reportedUserId: opponentId,
              reportedName: 'Ada',
              matchId: matchId,
            ),
            child: const Text('open'),
          ),
        ),
      ),
    ),
  );
}

Future<void> _open(WidgetTester tester, FakeReportRepository repo) async {
  useTallScreen(tester);
  await tester.pumpWidget(_host(repo, matchId: 'match-1'));
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

Future<void> _chooseReason(WidgetTester tester, String label) async {
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

FilledButton _sendButton(WidgetTester tester) => tester.widget<FilledButton>(
  find.widgetWithText(FilledButton, 'Send report'),
);

void main() {
  group('report sheet', () {
    testWidgets('lists every reason and needs one before sending', (
      tester,
    ) async {
      final repo = FakeReportRepository();
      await _open(tester, repo);

      expect(find.text('Report Ada'), findsOneWidget);
      for (final reason in ReportReason.values) {
        expect(find.text(reason.label), findsOneWidget);
      }
      expect(_sendButton(tester).onPressed, isNull);

      await _chooseReason(tester, 'Cheating');
      expect(_sendButton(tester).onPressed, isNotNull);
    });

    testWidgets('sends reason, description and match, then confirms', (
      tester,
    ) async {
      final repo = FakeReportRepository();
      await _open(tester, repo);
      await _chooseReason(tester, 'Harassment or abuse');
      await tester.enterText(
        find.byKey(const Key('report-description')),
        '  Insults in chat  ',
      );
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();

      expect(repo.submissions, hasLength(1));
      final s = repo.submissions.single;
      expect(s.reportedUserId, opponentId);
      expect(s.reason, ReportReason.harassment);
      expect(s.description, '  Insults in chat  '); // trimmed by repository
      expect(s.matchId, 'match-1');
      expect(find.text('Report Ada'), findsNothing); // sheet closed
      expect(find.textContaining('Report sent'), findsOneWidget);
    });

    testWidgets('cannot be sent twice while a report is in flight', (
      tester,
    ) async {
      final repo = FakeReportRepository()..gate = Completer<void>();
      await _open(tester, repo);
      await _chooseReason(tester, 'Cheating');

      await tester.tap(find.text('Send report'));
      await tester.pump();
      // While sending: a spinner instead of the label, the button disabled,
      // and the sheet cannot be dismissed.
      expect(find.text('Send report'), findsNothing);
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      await tester.tap(find.byType(FilledButton), warnIfMissed: false);
      await tester.pump();
      expect(repo.submissions, hasLength(1));

      repo.gate!.complete();
      await tester.pumpAndSettle();
      expect(repo.submissions, hasLength(1));
      expect(find.textContaining('Report sent'), findsOneWidget);
    });

    testWidgets('an existing open report closes with "already reported"', (
      tester,
    ) async {
      final repo = FakeReportRepository()
        ..error = const NetworkException('dup', statusCode: 409);
      await _open(tester, repo);
      await _chooseReason(tester, 'Cheating');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();

      expect(find.text('Report Ada'), findsNothing);
      expect(find.textContaining('already reported'), findsOneWidget);
      expect(find.textContaining('Report sent'), findsNothing);
    });

    testWidgets('other failures stay open with a message, and can retry', (
      tester,
    ) async {
      final repo = FakeReportRepository()
        ..error = const NetworkException('gone', statusCode: 404);
      await _open(tester, repo);
      await _chooseReason(tester, 'Cheating');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();

      expect(find.text("This player can't be reported here."), findsOneWidget);
      expect(find.text('Report Ada'), findsOneWidget);

      repo.error = const NetworkException(
        'You have sent a lot of reports today. Please try again tomorrow.',
        statusCode: 429,
      );
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(find.textContaining('a lot of reports today'), findsOneWidget);

      repo.error = const NetworkException('offline');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(find.textContaining("Couldn't send your report"), findsOneWidget);

      repo.error = null;
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(repo.submissions, hasLength(4));
      expect(find.textContaining('Report sent'), findsOneWidget);
    });

    testWidgets('cancel sends nothing', (tester) async {
      final repo = FakeReportRepository();
      await _open(tester, repo);
      await _chooseReason(tester, 'Cheating');
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(repo.submissions, isEmpty);
      expect(find.byType(SnackBar), findsNothing);
    });

    // Review M1: the field limits and counts Unicode code points, the unit
    // the server and PostgreSQL use - not visible characters.
    String described(WidgetTester tester) => tester
        .widget<TextField>(find.byKey(const Key('report-description')))
        .controller!
        .text;

    testWidgets('plain text stops at 500 characters, with a counter', (
      tester,
    ) async {
      await _open(tester, FakeReportRepository());
      await tester.enterText(
        find.byKey(const Key('report-description')),
        'x' * 600,
      );
      await tester.pump();
      expect(described(tester).length, maxReportDescriptionLength);
      expect(find.text('500/500'), findsOneWidget);
    });

    testWidgets('an emoji with a variation selector counts as two', (
      tester,
    ) async {
      await _open(tester, FakeReportRepository());
      // 300 x heart+VS16 = 600 code points (300 visible characters).
      await tester.enterText(
        find.byKey(const Key('report-description')),
        _heartEmoji * 300,
      );
      await tester.pump();
      final text = described(tester);
      expect(reportDescriptionLength(text), maxReportDescriptionLength);
      expect(text, _heartEmoji * 250);
      expect(find.text('500/500'), findsOneWidget);
    });

    testWidgets('an astral emoji counts as one, and is never split', (
      tester,
    ) async {
      await _open(tester, FakeReportRepository());
      await tester.enterText(
        find.byKey(const Key('report-description')),
        _grin * 600,
      );
      await tester.pump();
      final text = described(tester);
      expect(reportDescriptionLength(text), 500);
      expect(text.length, 1000); // UTF-16 units: every pair intact
      expect(text, _grin * 500);
    });

    testWidgets('what the field allows is sent as typed (500 code points)', (
      tester,
    ) async {
      final repo = FakeReportRepository();
      await _open(tester, repo);
      await _chooseReason(tester, 'Something else');
      await tester.enterText(
        find.byKey(const Key('report-description')),
        _heartEmoji * 250,
      );
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(
        reportDescriptionLength(repo.submissions.single.description!),
        500,
      );
    });
  });

  group('CodePointLengthLimitingFormatter (review M1)', () {
    const formatter = CodePointLengthLimitingFormatter(3);
    TextEditingValue edit(String text) => formatter.formatEditUpdate(
      TextEditingValue.empty,
      TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: text.length),
      ),
    );

    test('leaves text within the limit alone', () {
      expect(edit('abc').text, 'abc');
      expect(edit(_grin * 3).text, _grin * 3);
    });

    test('keeps the first code points of text over the limit', () {
      expect(edit('abcd').text, 'abc');
      expect(edit(_grin * 4).text, _grin * 3);
      // heart, VS16, heart = 3 code points; the second VS16 is cut.
      expect(edit(_heartEmoji * 2).text, '$_heartEmoji$_heart');
    });

    test('keeps the cursor inside the text', () {
      final value = edit('abcdef');
      expect(value.selection.baseOffset, 3);
    });
  });

  group('from a player profile', () {
    Future<FakeReportRepository> openProfile(
      WidgetTester tester,
      String userId,
    ) async {
      useTallScreen(tester);
      final auth = await signedIn();
      final repo = FakeReportRepository();
      final router = GoRouter(
        initialLocation: '/players/$userId',
        routes: [
          GoRoute(
            path: '/players/:userId',
            builder: (context, state) => PlayerProfileScreen(
              userId: state.pathParameters['userId']!,
              repository: FakeSocialRepository(),
              authController: auth.controller,
              reportRepository: repo,
            ),
          ),
        ],
      );
      await tester.pumpWidget(socialApp(router));
      await tester.pumpAndSettle();
      return repo;
    }

    testWidgets("someone else's profile can be reported, not about a match", (
      tester,
    ) async {
      final repo = await openProfile(tester, opponentId);
      await tester.tap(find.byKey(const Key('profile-report-button')));
      await tester.pumpAndSettle();
      expect(find.text('Report Ada Lovelace'), findsOneWidget);

      await _chooseReason(tester, 'Offensive name or avatar');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(repo.submissions.single.reportedUserId, opponentId);
      expect(repo.submissions.single.matchId, isNull);
      expect(find.textContaining('Report sent'), findsOneWidget);
    });

    testWidgets('your own profile has no report button', (tester) async {
      await openProfile(tester, myId);
      expect(find.byKey(const Key('profile-report-button')), findsNothing);
    });
  });

  group('from a match', () {
    MatchInfo match({List<MatchPlayerInfo>? players}) => MatchInfo(
      id: 'match-1',
      gameId: 'tic_tac_toe',
      status: 'ACTIVE',
      stateVersion: 0,
      state: {
        'board': List<String?>.filled(9, null),
        'playerOrder': ['user-1', 'user-2'],
        'moveCount': 0,
      },
      winnerUserId: null,
      resultIsDraw: false,
      players:
          players ??
          const [
            MatchPlayerInfo(userId: 'user-1', seat: 0, connected: true),
            MatchPlayerInfo(
              userId: 'user-2',
              seat: 1,
              connected: true,
              username: 'ada_l',
              displayName: 'Ada',
            ),
          ],
    );

    Widget game({MatchReportScope Function(Widget child)? scope}) {
      final screen = TicTacToeScreen(
        match: match(),
        currentUserId: 'user-1',
        lastRejection: null,
        onMove: (_) async {},
        onExit: () {},
        onResign: () async {},
        onOfferDraw: () async {},
        onAcceptDraw: () async {},
        onRejectDraw: () async {},
        financial: const MatchFinancialInfo.empty(),
        onDispute: null,
      );
      return MaterialApp(
        theme: AppTheme.dark,
        home: scope == null ? screen : scope(screen),
      );
    }

    testWidgets('a real game screen offers the report button in its status '
        'bar and reports about this match', (tester) async {
      useTallScreen(tester);
      final repo = FakeReportRepository();
      await tester.pumpWidget(
        game(
          scope: (child) => MatchReportScope(
            matchId: 'match-1',
            repository: repo,
            players: const [ReportablePlayer(userId: 'user-2', label: 'Ada')],
            child: child,
          ),
        ),
      );
      await tester.pumpAndSettle();

      final button = find.byKey(const Key('match-report-button'));
      expect(
        find.descendant(of: find.byType(MatchStatusBar), matching: button),
        findsOneWidget,
      );
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.text('Report Ada'), findsOneWidget);
      expect(find.textContaining('About this match'), findsOneWidget);

      await _chooseReason(tester, 'Unsportsmanlike conduct');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(repo.submissions.single.reportedUserId, 'user-2');
      expect(repo.submissions.single.matchId, 'match-1');
    });

    testWidgets('without a scope the status bar is unchanged', (tester) async {
      useTallScreen(tester);
      await tester.pumpWidget(game());
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('match-report-button')), findsNothing);
    });

    testWidgets('with several opponents it asks which one first', (
      tester,
    ) async {
      useTallScreen(tester);
      final repo = FakeReportRepository();
      await tester.pumpWidget(
        game(
          scope: (child) => MatchReportScope(
            matchId: 'match-1',
            repository: repo,
            players: const [
              ReportablePlayer(userId: 'user-2', label: 'Ada'),
              ReportablePlayer(userId: 'user-3', label: 'Grace'),
            ],
            child: child,
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('match-report-button')));
      await tester.pumpAndSettle();
      expect(find.text('Report which player?'), findsOneWidget);
      await tester.tap(find.text('Grace'));
      await tester.pumpAndSettle();
      expect(find.text('Report Grace'), findsOneWidget);

      await _chooseReason(tester, 'Cheating');
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(repo.submissions.single.reportedUserId, 'user-3');
    });
  });
}
