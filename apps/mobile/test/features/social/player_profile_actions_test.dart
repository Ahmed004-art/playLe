import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/social/player_profile_controller.dart';
import 'package:playle_mobile/core/social/social_models.dart';

import '../../core/games/fake_games_repository.dart';
import '../../core/social/fake_social_repository.dart';
import '../../core/social/friends_harness.dart';
import 'social_test_support.dart';

// Phase 14.7 (ADR-037): the relationship actions on a player's profile.

const _ada = PlayerSummary(
  id: opponentId,
  username: 'ada_l',
  displayName: 'Ada Lovelace',
);

const _keys = {
  'add': Key('profile-add-friend'),
  'cancel': Key('profile-cancel-request'),
  'accept': Key('profile-accept-request'),
  'decline': Key('profile-decline-request'),
  'challenge': Key('profile-challenge'),
  'remove': Key('profile-remove-friend'),
  'block': Key('profile-block'),
  'unblock': Key('profile-unblock'),
};

class _Opened {
  _Opened(this.harness, this.router);

  final FriendsHarness harness;
  final GoRouter router;

  FakeSocialRepository get social => harness.social;
}

Future<_Opened> _open(
  WidgetTester tester, {
  void Function(FakeSocialRepository social)? seed,
  String userId = opponentId,
  double width = 800,
}) async {
  final harness = FriendsHarness();
  harness.social.directory[_ada.id] = _ada;
  seed?.call(harness.social);
  useTallScreen(tester, width: width);
  final auth = await signedIn();
  final router = buildSocialRouter(
    auth: auth.controller,
    social: harness.social,
    friends: harness,
    initialLocation: '/players/$userId',
  );
  await tester.pumpWidget(socialApp(router));
  await tester.pumpAndSettle();
  return _Opened(harness, router);
}

void _expectOnly(Set<String> shown) {
  for (final MapEntry(key: name, value: key) in _keys.entries) {
    expect(
      find.byKey(key),
      shown.contains(name) ? findsOneWidget : findsNothing,
      reason: name,
    );
  }
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  group('the action matrix', () {
    testWidgets('NONE: Add friend and Block', (tester) async {
      await _open(tester);
      _expectOnly({'add', 'block'});
    });

    testWidgets('REQUEST_SENT: Request sent, Cancel and Block', (tester) async {
      await _open(
        tester,
        seed: (s) => s.outgoing.add(
          buildRequest(id: 'out-1', direction: FriendRequestDirection.outgoing),
        ),
      );
      _expectOnly({'cancel', 'block'});
      expect(find.text('Request sent'), findsOneWidget);
    });

    testWidgets('REQUEST_RECEIVED: Accept, Decline and Block', (tester) async {
      await _open(tester, seed: (s) => s.incoming.add(buildRequest()));
      _expectOnly({'accept', 'decline', 'block'});
      expect(find.text('Wants to be your friend'), findsOneWidget);
    });

    testWidgets('FRIEND: Friends, Challenge, Remove and Block', (tester) async {
      await _open(tester, seed: (s) => s.friends.add(buildFriend()));
      _expectOnly({'challenge', 'remove', 'block'});
      expect(find.text('Friends'), findsOneWidget);
    });

    testWidgets('BLOCKED_BY_YOU: Unblock only', (tester) async {
      await _open(tester, seed: (s) => s.blocks.add(buildBlocked()));
      _expectOnly({'unblock'});
      expect(find.text('You blocked this player'), findsOneWidget);
    });

    testWidgets('your own profile: no relationship actions', (tester) async {
      await _open(tester, userId: myId);
      _expectOnly({});
      expect(find.byKey(const Key('profile-actions')), findsNothing);
    });

    testWidgets('an unknown or new state fails closed: no actions', (
      tester,
    ) async {
      await _open(
        tester,
        seed: (s) => s.relationshipOverride = PlayerRelationship.unknown,
      );
      _expectOnly({});
      expect(find.byKey(const Key('profile-actions')), findsNothing);
      // The rest of the profile still shows.
      expect(find.text('Ada Lovelace'), findsOneWidget);
    });

    testWidgets('a SELF state on someone else\'s id also shows nothing', (
      tester,
    ) async {
      await _open(
        tester,
        seed: (s) => s.relationshipOverride = const PlayerRelationship(
          PlayerRelationshipState.self,
        ),
      );
      _expectOnly({});
    });
  });

  group('acting', () {
    testWidgets('Add friend sends, reports, and shows the new state', (
      tester,
    ) async {
      final opened = await _open(tester);

      await _tap(tester, find.byKey(_keys['add']!));

      expect(find.text('Friend request sent to Ada Lovelace.'), findsOneWidget);
      expect(opened.social.log, contains('send:$opponentId'));
      _expectOnly({'cancel', 'block'});
    });

    testWidgets('Accept and Decline use the server request id', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.incoming.add(buildRequest(id: 'in-5')),
      );

      await _tap(tester, find.byKey(_keys['accept']!));

      expect(opened.social.log, contains('accept:in-5'));
      expect(
        find.text('You and Ada Lovelace are now friends.'),
        findsOneWidget,
      );
      _expectOnly({'challenge', 'remove', 'block'});
    });

    testWidgets('Decline returns to NONE', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.incoming.add(buildRequest(id: 'in-6')),
      );

      await _tap(tester, find.byKey(_keys['decline']!));

      expect(opened.social.log, contains('decline:in-6'));
      _expectOnly({'add', 'block'});
    });

    testWidgets('Cancel request returns to NONE', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.outgoing.add(
          buildRequest(id: 'out-2', direction: FriendRequestDirection.outgoing),
        ),
      );

      await _tap(tester, find.byKey(_keys['cancel']!));

      expect(opened.social.log, contains('cancel:out-2'));
      _expectOnly({'add', 'block'});
    });

    testWidgets('Remove asks first, with the Friends screen\'s wording', (
      tester,
    ) async {
      final opened = await _open(
        tester,
        seed: (s) => s.friends.add(buildFriend()),
      );

      await _tap(tester, find.byKey(_keys['remove']!));
      expect(find.text('Remove Ada Lovelace?'), findsOneWidget);
      expect(
        find.text(
          'You will no longer be friends. You can send a new request later.',
        ),
        findsOneWidget,
      );
      await _tap(tester, find.text('Cancel'));
      expect(opened.social.callsTo('remove'), 0);

      await _tap(tester, find.byKey(_keys['remove']!));
      await _tap(tester, find.widgetWithText(FilledButton, 'Remove'));

      expect(opened.social.log, contains('remove:$opponentId'));
      _expectOnly({'add', 'block'});
    });

    testWidgets('Block asks first, then shows Unblock', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.friends.add(buildFriend()),
      );

      await _tap(tester, find.byKey(_keys['block']!));
      expect(find.text('Block Ada Lovelace?'), findsOneWidget);
      await _tap(tester, find.widgetWithText(FilledButton, 'Block'));

      expect(opened.social.log, contains('block:$opponentId'));
      expect(find.text('Ada Lovelace is blocked.'), findsOneWidget);
      _expectOnly({'unblock'});
    });

    testWidgets('Unblock restores nothing: back to Add friend', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.blocks.add(buildBlocked()),
      );

      await _tap(tester, find.byKey(_keys['unblock']!));

      expect(opened.social.log, contains('unblock:$opponentId'));
      _expectOnly({'add', 'block'});
    });

    testWidgets(
      'Challenge opens the existing game picker and sends a free-play challenge',
      (tester) async {
        final opened = await _open(
          tester,
          seed: (s) => s.friends.add(buildFriend()),
        );

        await _tap(tester, find.byKey(_keys['challenge']!));
        expect(find.text('Challenge Ada Lovelace'), findsOneWidget);
        expect(
          find.text('Choose a game. This is a free-play challenge.'),
          findsOneWidget,
        );
        await _tap(tester, find.text(testGame.displayName));

        expect(opened.harness.challenges, [
          (gameId: testGame.id, opponentId: opponentId),
        ]);
        expect(
          find.textContaining('Challenge sent to Ada Lovelace'),
          findsOneWidget,
        );
        expect(find.text('Open lobby'), findsOneWidget);
      },
    );

    testWidgets('closing the game picker sends nothing', (tester) async {
      final opened = await _open(
        tester,
        seed: (s) => s.friends.add(buildFriend()),
      );

      await _tap(tester, find.byKey(_keys['challenge']!));
      await tester.tapAt(const Offset(10, 10)); // outside the sheet
      await tester.pumpAndSettle();

      expect(opened.harness.challenges, isEmpty);
    });
  });

  group('serialised, refreshed, stale', () {
    testWidgets('every button is disabled while an action is in flight', (
      tester,
    ) async {
      final opened = await _open(tester);
      final gate = Completer<void>();
      opened.social.gates['send'] = gate;

      await tester.tap(find.byKey(_keys['add']!));
      await tester.pump();

      expect(find.byKey(const Key('profile-action-busy')), findsOneWidget);
      for (final key in [_keys['add']!, _keys['block']!]) {
        final button = tester.widget<ButtonStyleButton>(find.byKey(key));
        expect(button.onPressed, isNull);
      }
      await tester.tap(find.byKey(_keys['block']!), warnIfMissed: false);
      await tester.pump();
      expect(find.text('Block Ada Lovelace?'), findsNothing);

      gate.complete();
      await tester.pumpAndSettle();
      expect(opened.social.callsTo('send'), 1);
      expect(opened.social.callsTo('block'), 0);
    });

    testWidgets('a stale action says so and shows the refreshed state', (
      tester,
    ) async {
      final opened = await _open(
        tester,
        seed: (s) => s.incoming.add(buildRequest(id: 'in-1')),
      );
      // They cancelled it after the profile loaded.
      opened.social.incoming.clear();

      await _tap(tester, find.byKey(_keys['accept']!));

      expect(find.text(profileChangedMessage), findsOneWidget);
      _expectOnly({'add', 'block'});
    });

    testWidgets('an expired session offers to sign in again', (tester) async {
      final opened = await _open(tester);
      opened.social.errors['send'] = const NetworkException(
        'Unauthorized',
        statusCode: 401,
      );

      await _tap(tester, find.byKey(_keys['add']!));

      expect(
        find.text('Your session has expired. Please sign in again.'),
        findsWidgets,
      );
    });
  });

  group('review M1 and L3', () {
    testWidgets(
      'a limit refusal (409) shows the server reason and keeps the actions',
      (tester) async {
        final opened = await _open(
          tester,
          seed: (s) => s.incoming.add(buildRequest(id: 'in-1')),
        );
        opened.social.errors['accept'] = const NetworkException(
          'Your friend list is full (limit 200)',
          statusCode: 409,
        );

        await _tap(tester, find.byKey(_keys['accept']!));

        expect(
          find.text('Your friend list is full (limit 200)'),
          findsOneWidget,
        );
        expect(find.text(profileChangedMessage), findsNothing);
        _expectOnly({'accept', 'decline', 'block'});
      },
    );

    testWidgets('a pending-request limit on Add friend shows the reason', (
      tester,
    ) async {
      final opened = await _open(tester);
      opened.social.errors['send'] = const NetworkException(
        'You have too many pending friend requests (limit 50)',
        statusCode: 409,
      );

      await _tap(tester, find.byKey(_keys['add']!));

      expect(
        find.text('You have too many pending friend requests (limit 50)'),
        findsOneWidget,
      );
      _expectOnly({'add', 'block'});
    });

    testWidgets('a challenge refused with a 409 shows the server reason', (
      tester,
    ) async {
      final opened = await _open(
        tester,
        seed: (s) => s.friends.add(buildFriend()),
      );
      opened.harness.challengeError = const NetworkException(
        'A challenge to this player is already pending',
        statusCode: 409,
      );

      await _tap(tester, find.byKey(_keys['challenge']!));
      await _tap(tester, find.text(testGame.displayName));

      expect(
        find.text('A challenge to this player is already pending'),
        findsOneWidget,
      );
      expect(find.text('Open lobby'), findsNothing);
      expect(find.text(profileChangedMessage), findsNothing);
    });

    testWidgets(
      'closing the profile while an action runs updates nothing afterwards',
      (tester) async {
        final harness = FriendsHarness();
        harness.social.directory[_ada.id] = _ada;
        useTallScreen(tester);
        final auth = await signedIn();
        final router = buildSocialRouter(
          auth: auth.controller,
          social: harness.social,
          friends: harness,
        );
        await tester.pumpWidget(socialApp(router));
        await tester.pumpAndSettle();
        unawaited(router.push('/players/$opponentId'));
        await tester.pumpAndSettle();
        final gate = Completer<void>();
        harness.social.gates['send'] = gate;

        await tester.tap(find.byKey(_keys['add']!));
        await tester.pump();
        router.pop();
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('profile-actions')), findsNothing);

        gate.complete();
        await tester.pumpAndSettle();

        expect(tester.takeException(), isNull);
        // The request went through, but the closed screen said nothing.
        expect(harness.social.callsTo('send'), 1);
        expect(find.text('Friend request sent to Ada Lovelace.'), findsNothing);
      },
    );
  });

  testWidgets('on a 320 px screen the friend actions fit without overflow', (
    tester,
  ) async {
    await _open(tester, width: 320, seed: (s) => s.friends.add(buildFriend()));

    expect(tester.takeException(), isNull);
    _expectOnly({'challenge', 'remove', 'block'});
    for (final key in [
      _keys['challenge']!,
      _keys['remove']!,
      _keys['block']!,
    ]) {
      expect(tester.getRect(find.byKey(key)).right, lessThanOrEqualTo(320));
    }
  });
}
