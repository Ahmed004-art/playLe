import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:playle_mobile/core/auth/app_user.dart';
import 'package:playle_mobile/core/betting/betting_models.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/match/match_models.dart';
import 'package:playle_mobile/core/match_stakes/match_stake_models.dart';
import 'package:playle_mobile/core/theme/app_theme.dart';
import 'package:playle_mobile/features/auth/account_screen.dart';
import 'package:playle_mobile/features/betting/betting_detail_screen.dart';
import 'package:playle_mobile/features/betting/betting_history_screen.dart';

import '../../core/betting/fake_betting_repository.dart';
import '../../core/games/fake_games_repository.dart';
import '../../core/match/fake_match_repository.dart';
import '../social/social_test_support.dart';

const _me = bettingMe;
const _other = bettingOpponent;

const _player = AppUser(
  id: _me,
  email: 'player@example.com',
  username: 'playerone',
  role: 'USER',
  status: 'ACTIVE',
);

class _ThrowingMatchRepository extends FakeMatchRepository {
  _ThrowingMatchRepository(this.error);
  final Object error;

  @override
  Future<MatchFinancialInfo> getFinancial(String matchId) async => throw error;
}

Future<void> _open(
  WidgetTester tester, {
  required FakeBettingRepository betting,
  FakeMatchRepository? matches,
  String location = '/betting-history',
}) async {
  useTallScreen(tester);
  final auth = await signedIn(user: _player);
  final matchRepo = matches ?? FakeMatchRepository();
  final router = GoRouter(
    initialLocation: location,
    routes: [
      GoRoute(
        path: '/account',
        builder: (context, state) =>
            AccountScreen(authController: auth.controller),
      ),
      GoRoute(
        path: '/betting-history',
        builder: (context, state) => BettingHistoryScreen(
          repository: betting,
          gamesRepository: FakeGamesRepository(),
          authController: auth.controller,
        ),
        routes: [
          GoRoute(
            path: ':matchId',
            builder: (context, state) => BettingDetailScreen(
              matchId: state.pathParameters['matchId']!,
              matchRepository: matchRepo,
              gamesRepository: FakeGamesRepository(),
              authController: auth.controller,
            ),
          ),
        ],
      ),
    ],
  );
  await tester.pumpWidget(
    MaterialApp.router(theme: AppTheme.dark, routerConfig: router),
  );
  await tester.pumpAndSettle();
}

BettingHistoryPage _page(List<Map<String, dynamic>> items) =>
    BettingHistoryPage(
      items: items.map(BettingHistoryEntry.fromJson).toList(),
      nextCursor: null,
    );

MatchInfo _match({
  String? winner,
  bool draw = false,
  String status = 'COMPLETED',
}) => MatchInfo(
  id: 'm1',
  gameId: 'tic_tac_toe',
  status: status,
  stateVersion: 5,
  state: const {},
  winnerUserId: winner,
  resultIsDraw: draw,
  players: const [
    MatchPlayerInfo(userId: _me, seat: 0, connected: true, username: 'me'),
    MatchPlayerInfo(
      userId: _other,
      seat: 1,
      connected: true,
      username: 'ada_l',
      displayName: 'Ada',
    ),
  ],
);

MatchFinancialInfo _settledWin() => MatchFinancialInfo(
  stake: MatchStakeInfo(
    id: 's',
    status: 'SETTLED',
    currency: 'SLE',
    stakeAmountMinor: '1000',
    poolAmountMinor: '2000',
    players: [
      MatchStakePlayerInfo(userId: _me, heldAt: DateTime.utc(2026, 11, 20)),
      MatchStakePlayerInfo(userId: _other, heldAt: DateTime.utc(2026, 11, 20)),
    ],
  ),
  settlement: SettlementInfo(
    id: 'st',
    outcome: 'WIN',
    status: 'COMPLETED',
    currency: 'SLE',
    poolAmountMinor: '2000',
    platformFeeAmountMinor: '200',
    entries: const [
      SettlementEntryInfo(
        userId: _me,
        role: 'WINNER',
        availableDeltaMinor: '1800',
        heldDeltaMinor: '-1000',
      ),
      SettlementEntryInfo(
        userId: _other,
        role: 'LOSER',
        availableDeltaMinor: '0',
        heldDeltaMinor: '-1000',
      ),
    ],
    completedAt: DateTime.utc(2026, 11, 20, 10, 5),
  ),
);

void main() {
  group('BettingHistoryScreen', () {
    testWidgets(
      'distinguishes wins, losses, draws, refunds, free and pending',
      (tester) async {
        final betting = FakeBettingRepository()
          ..pages = [
            _page([
              bettingItemJson(
                id: 'w',
                outcome: 'WIN',
                winnerUserId: _me,
                financial: financialJson(payout: '1800', net: '800'),
              ),
              bettingItemJson(
                id: 'l',
                outcome: 'LOSS',
                winnerUserId: _other,
                financial: financialJson(payout: '0', net: '-1000'),
              ),
              bettingItemJson(
                id: 'd',
                outcome: 'DRAW',
                resultIsDraw: true,
                financial: financialJson(
                  settlementOutcome: 'DRAW',
                  fee: '0',
                  payout: '1000',
                  net: '0',
                ),
              ),
              bettingItemJson(
                id: 'r',
                status: 'CANCELLED',
                outcome: 'REFUND',
                financial: financialJson(
                  stakeStatus: 'REFUNDED',
                  settlementOutcome: 'CANCELLED',
                  stakeAmountMinor: '750',
                  pool: '750',
                  fee: '0',
                  payout: '750',
                  net: '0',
                ),
              ),
              bettingItemJson(id: 'f', outcome: 'FREE', winnerUserId: _me),
              bettingItemJson(
                id: 'p',
                status: 'ACTIVE',
                outcome: 'PENDING',
                financial: financialJson(
                  stakeStatus: 'ACTIVE',
                  settlementStatus: null,
                  settlementOutcome: null,
                  pool: null,
                  fee: null,
                  stakeAmountMinor: '300',
                ),
              ),
            ]),
          ];

        await _open(tester, betting: betting);

        expect(find.text('Won'), findsWidgets); // a row and the chip
        expect(find.text('+Le 8.00'), findsOneWidget);
        expect(find.text('-Le 10.00'), findsOneWidget);
        expect(find.text('Draw'), findsOneWidget);
        expect(find.text('Refunded'), findsOneWidget);
        expect(find.text('Le 0.00'), findsNWidgets(2)); // draw and refund
        expect(find.text('Free match'), findsOneWidget);
        expect(find.text('Free'), findsWidgets); // the amount and the chip
        expect(find.text('In play'), findsOneWidget);
        expect(find.text('Le 3.00 staked'), findsOneWidget);
        expect(find.text('Tic-Tac-Toe · vs Ada'), findsNWidgets(6));
      },
    );

    testWidgets(
      'finished matches still settling are never in play or awaiting stakes (M1)',
      (tester) async {
        final betting = FakeBettingRepository()
          ..pages = [
            _page([
              // Completed, but settlement never ran: the stake is still ACTIVE.
              bettingItemJson(
                id: 'c',
                outcome: 'PENDING',
                winnerUserId: _me,
                financial: financialJson(
                  stakeStatus: 'ACTIVE',
                  settlementStatus: null,
                  settlementOutcome: null,
                  pool: null,
                  fee: null,
                ),
              ),
              // Cancelled, my stake held, refund not yet run: stake PENDING.
              bettingItemJson(
                id: 'x',
                status: 'CANCELLED',
                outcome: 'PENDING',
                financial: financialJson(
                  stakeStatus: 'PENDING',
                  settlementStatus: null,
                  settlementOutcome: null,
                  pool: null,
                  fee: null,
                ),
              ),
            ]),
          ];
        await _open(tester, betting: betting);

        expect(find.text('Settlement pending'), findsOneWidget);
        expect(find.text('Refund pending'), findsOneWidget);
        expect(find.text('In play'), findsNothing);
        expect(find.text('Awaiting stakes'), findsNothing);
      },
    );

    testWidgets('an untaken stake is never shown as staked (L1)', (
      tester,
    ) async {
      final betting = FakeBettingRepository()
        ..pages = [
          _page([
            bettingItemJson(
              id: 'w',
              status: 'WAITING',
              outcome: 'PENDING',
              financial: financialJson(
                stakeStatus: 'PENDING',
                stakeHeld: false,
                settlementStatus: null,
                settlementOutcome: null,
                pool: null,
                fee: null,
                stakeAmountMinor: '400',
              ),
            ),
            bettingItemJson(
              id: 'h',
              status: 'WAITING',
              outcome: 'PENDING',
              financial: financialJson(
                stakeStatus: 'PENDING',
                settlementStatus: null,
                settlementOutcome: null,
                pool: null,
                fee: null,
                stakeAmountMinor: '500',
              ),
            ),
          ]),
        ];
      await _open(tester, betting: betting);

      expect(find.text('Le 4.00 stake (not yet taken)'), findsOneWidget);
      expect(find.text('Le 4.00 staked'), findsNothing);
      expect(find.text('Le 5.00 staked'), findsOneWidget);
      expect(find.text('Awaiting stakes'), findsNWidgets(2));
    });

    testWidgets('a free win never shows money', (tester) async {
      final betting = FakeBettingRepository()
        ..pages = [
          _page([bettingItemJson(outcome: 'FREE', winnerUserId: _me)]),
        ];
      await _open(tester, betting: betting);
      expect(find.textContaining('Le '), findsNothing);
      expect(find.text('Free match'), findsOneWidget);
    });

    testWidgets('an outcome chip filters through the API', (tester) async {
      final betting = FakeBettingRepository()
        ..pages = [
          _page([bettingItemJson(id: 'f')]),
          _page([]),
        ];
      await _open(tester, betting: betting);

      await tester.tap(find.widgetWithText(ChoiceChip, 'Refunds'));
      await tester.pumpAndSettle();

      expect(betting.requests.last.filter.outcome, BettingOutcome.refund);
      expect(find.text('No matches fit these filters.'), findsOneWidget);

      await tester.tap(find.text('Clear filters'));
      await tester.pumpAndSettle();
      expect(betting.requests.last.filter.isEmpty, isTrue);
    });

    testWidgets('the game filter lists the catalog', (tester) async {
      final betting = FakeBettingRepository();
      await _open(tester, betting: betting);

      await tester.tap(find.byKey(const Key('betting-game-filter')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Tic-Tac-Toe').last);
      await tester.pumpAndSettle();

      expect(betting.requests.last.filter.gameId, 'tic_tac_toe');
    });

    testWidgets('an empty history says so', (tester) async {
      await _open(tester, betting: FakeBettingRepository());
      expect(
        find.text(
          'No betting history yet. Finished matches will show up here.',
        ),
        findsOneWidget,
      );
    });

    testWidgets('an expired session asks to sign in again', (tester) async {
      final betting = FakeBettingRepository()
        ..error = const NetworkException('expired', statusCode: 401);
      await _open(tester, betting: betting);
      expect(find.text('Sign in again'), findsOneWidget);
      expect(find.text('Retry'), findsNothing);
    });

    testWidgets('a load failure offers a retry', (tester) async {
      final betting = FakeBettingRepository()
        ..error = const NetworkException('down', statusCode: 503);
      await _open(tester, betting: betting);
      expect(find.text('Retry'), findsOneWidget);
    });

    testWidgets('tapping a row opens its breakdown', (tester) async {
      final betting = FakeBettingRepository()
        ..pages = [
          _page([
            bettingItemJson(
              outcome: 'WIN',
              winnerUserId: _me,
              financial: financialJson(payout: '1800', net: '800'),
            ),
          ]),
        ];
      final matches = FakeMatchRepository()
        ..matchToReturn = _match(winner: _me)
        ..financialToReturn = _settledWin();
      await _open(tester, betting: betting, matches: matches);

      await tester.tap(find.text('+Le 8.00'));
      await tester.pumpAndSettle();

      expect(find.text('Match finances'), findsOneWidget);
    });
  });

  group('BettingDetailScreen', () {
    testWidgets('shows the full breakdown of a settled win', (tester) async {
      final matches = FakeMatchRepository()
        ..matchToReturn = _match(winner: _me)
        ..financialToReturn = _settledWin();
      await _open(
        tester,
        betting: FakeBettingRepository(),
        matches: matches,
        location: '/betting-history/m1',
      );

      expect(find.text('Won'), findsWidgets);
      expect(find.text('Tic-Tac-Toe · vs Ada'), findsOneWidget);
      expect(find.text('Le 10.00'), findsOneWidget); // your stake
      expect(find.text('Le 20.00'), findsOneWidget); // pool
      expect(find.text('Le 2.00'), findsOneWidget); // fee
      expect(find.text('Le 18.00'), findsOneWidget); // payout
      expect(find.text('+Le 8.00'), findsOneWidget); // net
      expect(find.text('Completed'), findsOneWidget);
    });

    testWidgets('a loss shows a zero payout and a net loss', (tester) async {
      final win = _settledWin();
      final matches = FakeMatchRepository()
        ..matchToReturn = _match(winner: _other)
        ..financialToReturn = MatchFinancialInfo(
          stake: win.stake,
          settlement: SettlementInfo(
            id: 'st',
            outcome: 'WIN',
            status: 'COMPLETED',
            currency: 'SLE',
            poolAmountMinor: '2000',
            platformFeeAmountMinor: '200',
            entries: const [
              SettlementEntryInfo(
                userId: _me,
                role: 'LOSER',
                availableDeltaMinor: '0',
                heldDeltaMinor: '-1000',
              ),
            ],
            completedAt: DateTime.utc(2026, 11, 20),
          ),
        );
      await _open(
        tester,
        betting: FakeBettingRepository(),
        matches: matches,
        location: '/betting-history/m1',
      );
      expect(find.text('Lost'), findsWidgets);
      expect(find.text('Le 0.00'), findsOneWidget);
      expect(find.text('-Le 10.00'), findsOneWidget);
    });

    testWidgets(
      'a finished match not yet settled shows the game result but no money',
      (tester) async {
        final win = _settledWin();
        final matches = FakeMatchRepository()
          ..matchToReturn = _match(winner: _me)
          ..financialToReturn = MatchFinancialInfo(
            stake: win.stake,
            settlement: null,
          );
        await _open(
          tester,
          betting: FakeBettingRepository(),
          matches: matches,
          location: '/betting-history/m1',
        );

        expect(find.text('Settlement pending'), findsOneWidget);
        expect(find.textContaining('Won'), findsOneWidget); // game result row
        expect(find.text('Not settled yet'), findsNWidgets(5));
        expect(find.textContaining('+Le'), findsNothing);
      },
    );

    MatchFinancialInfo unsettled(String stakeStatus, {DateTime? myHeldAt}) =>
        MatchFinancialInfo(
          stake: MatchStakeInfo(
            id: 's',
            status: stakeStatus,
            currency: 'SLE',
            stakeAmountMinor: '1000',
            poolAmountMinor: '2000',
            players: [
              MatchStakePlayerInfo(userId: _me, heldAt: myHeldAt),
              MatchStakePlayerInfo(
                userId: _other,
                heldAt: DateTime.utc(2026, 11, 20),
              ),
            ],
          ),
          settlement: null,
        );

    testWidgets(
      'a completed match with an ACTIVE stake is settlement pending (M1)',
      (tester) async {
        final matches = FakeMatchRepository()
          ..matchToReturn = _match(winner: _me)
          ..financialToReturn = unsettled(
            'ACTIVE',
            myHeldAt: DateTime.utc(2026, 11, 20),
          );
        await _open(
          tester,
          betting: FakeBettingRepository(),
          matches: matches,
          location: '/betting-history/m1',
        );
        expect(find.text('Settlement pending'), findsOneWidget);
        expect(find.textContaining('has ended'), findsOneWidget);
        expect(find.text('In play'), findsNothing);
        expect(find.textContaining('in play'), findsNothing);
        expect(find.text('Le 10.00'), findsOneWidget); // the held stake
      },
    );

    testWidgets(
      'a cancelled match with my stake still held is refund pending (M1)',
      (tester) async {
        final matches = FakeMatchRepository()
          ..matchToReturn = _match(status: 'CANCELLED')
          ..financialToReturn = unsettled(
            'PENDING',
            myHeldAt: DateTime.utc(2026, 11, 20),
          );
        await _open(
          tester,
          betting: FakeBettingRepository(),
          matches: matches,
          location: '/betting-history/m1',
        );
        expect(find.text('Refund pending'), findsOneWidget);
        expect(find.textContaining('will be refunded'), findsOneWidget);
        expect(find.text('Awaiting stakes'), findsNothing);
        expect(find.textContaining('confirm'), findsNothing);
      },
    );

    testWidgets('a stake not yet taken says so (L1)', (tester) async {
      final matches = FakeMatchRepository()
        ..matchToReturn = _match(status: 'WAITING')
        ..financialToReturn = unsettled('PENDING');
      await _open(
        tester,
        betting: FakeBettingRepository(),
        matches: matches,
        location: '/betting-history/m1',
      );
      expect(find.text('Awaiting stakes'), findsOneWidget);
      expect(find.text('Le 10.00 (not yet taken)'), findsOneWidget);
      expect(find.textContaining('Nothing has been taken'), findsOneWidget);
    });

    testWidgets(
      'an unresolved completed settlement shows Under review and no amounts (L2)',
      (tester) async {
        final win = _settledWin();
        final matches = FakeMatchRepository()
          ..matchToReturn = _match(winner: _me)
          ..financialToReturn = MatchFinancialInfo(
            stake: win.stake,
            // Completed, but my only entry contradicts the outcome.
            settlement: SettlementInfo(
              id: 'st',
              outcome: 'DRAW',
              status: 'COMPLETED',
              currency: 'SLE',
              poolAmountMinor: '2000',
              platformFeeAmountMinor: '200',
              entries: const [
                SettlementEntryInfo(
                  userId: _me,
                  role: 'WINNER',
                  availableDeltaMinor: '1800',
                  heldDeltaMinor: '-1000',
                ),
              ],
              completedAt: DateTime.utc(2026, 11, 20),
            ),
          );
        await _open(
          tester,
          betting: FakeBettingRepository(),
          matches: matches,
          location: '/betting-history/m1',
        );
        // The headline plus the pool, fee, payout and net rows.
        expect(find.text('Under review'), findsNWidgets(5));
        expect(find.text('Not settled yet'), findsNothing);
        for (final amount in ['Le 20.00', 'Le 2.00', 'Le 18.00', '+Le 8.00']) {
          expect(find.text(amount), findsNothing);
        }
        expect(find.text('Le 10.00'), findsOneWidget); // the agreed stake only
      },
    );

    testWidgets('a free match says no money was staked', (tester) async {
      final matches = FakeMatchRepository()
        ..matchToReturn = _match(winner: _me)
        ..financialToReturn = const MatchFinancialInfo.empty();
      await _open(
        tester,
        betting: FakeBettingRepository(),
        matches: matches,
        location: '/betting-history/m1',
      );
      expect(find.text('Free match'), findsOneWidget);
      expect(find.text('None - free match'), findsOneWidget);
    });

    testWidgets("someone else's match is simply not found", (tester) async {
      await _open(
        tester,
        betting: FakeBettingRepository(),
        matches: _ThrowingMatchRepository(
          const NetworkException('not found', statusCode: 404),
        ),
        location: '/betting-history/someone-elses',
      );
      expect(find.text('Match not found.'), findsOneWidget);
      expect(find.textContaining('Le '), findsNothing);
    });
  });

  testWidgets('the account screen opens betting history', (tester) async {
    await _open(tester, betting: FakeBettingRepository(), location: '/account');
    await tester.ensureVisible(find.text('Betting history'));
    await tester.tap(find.text('Betting history'));
    await tester.pumpAndSettle();
    expect(find.byType(BettingHistoryScreen), findsOneWidget);
  });
}
