import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/social/player_profile_controller.dart';
import 'package:playle_mobile/core/social/player_profile_state.dart';
import 'package:playle_mobile/core/social/social_actions.dart';
import 'package:playle_mobile/core/social/social_models.dart';

import '../games/fake_games_repository.dart';
import 'fake_social_repository.dart';
import 'friends_harness.dart';

// Phase 14.7 (ADR-037): relationship actions on a player's profile.

const _ada = PlayerSummary(
  id: opponentId,
  username: 'ada_l',
  displayName: 'Ada Lovelace',
);

class _Setup {
  _Setup(this.harness, this.controller);

  final FriendsHarness harness;
  final PlayerProfileController controller;

  FakeSocialRepository get social => harness.social;

  PlayerRelationship get relationship =>
      (controller.state as PlayerProfileLoaded).profile.relationship;
}

Future<_Setup> _loaded({
  void Function(FakeSocialRepository social)? seed,
  bool withChallenge = true,
}) async {
  final harness = FriendsHarness();
  harness.social.directory[_ada.id] = _ada;
  seed?.call(harness.social);
  final controller = PlayerProfileController(
    harness.social,
    userId: opponentId,
    gamesRepository: withChallenge ? harness.games : null,
    createChallenge: withChallenge ? harness.createChallenge : null,
  );
  addTearDown(controller.dispose);
  await controller.load();
  return _Setup(harness, controller);
}

const _none = PlayerRelationship(PlayerRelationshipState.none);
const _friend = PlayerRelationship(PlayerRelationshipState.friend);
const _blocked = PlayerRelationship(PlayerRelationshipState.blockedByYou);

SocialActionSuccess _success(SocialActionResult r) {
  expect(r, isA<SocialActionSuccess>());
  return r as SocialActionSuccess;
}

SocialActionFailure _failure(SocialActionResult r) {
  expect(r, isA<SocialActionFailure>());
  return r as SocialActionFailure;
}

void main() {
  group('each relationship action calls its endpoint, then re-fetches', () {
    test('NONE: Add friend sends a request -> REQUEST_SENT', () async {
      final s = await _loaded();
      expect(s.relationship, _none);

      final r = _success(await s.controller.sendFriendRequest());

      expect(r.message, 'Friend request sent to Ada Lovelace.');
      expect(s.social.log, contains('send:$opponentId'));
      expect(s.social.profileCalls, 2);
      expect(s.relationship.state, PlayerRelationshipState.requestSent);
      expect(s.relationship.requestId, isNotNull);
    });

    test('a crossed request becomes a friendship', () async {
      final s = await _loaded(
        seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
      );
      // The profile says REQUEST_RECEIVED, so Add friend is not offered; a
      // send can still cross on the server if the profile was stale.
      s.social.relationshipOverride = _none;
      await s.controller.refresh();
      s.social.relationshipOverride = null;

      final r = _success(await s.controller.sendFriendRequest());

      expect(r.message, 'You and Ada Lovelace are now friends.');
      expect(s.relationship, _friend);
    });

    test('REQUEST_SENT: Cancel uses the server request id -> NONE', () async {
      final s = await _loaded(
        seed: (social) => social.outgoing.add(
          buildRequest(id: 'out-1', direction: FriendRequestDirection.outgoing),
        ),
      );
      expect(
        s.relationship,
        const PlayerRelationship(
          PlayerRelationshipState.requestSent,
          requestId: 'out-1',
        ),
      );

      final r = _success(await s.controller.cancelFriendRequest());

      expect(r.message, 'Request to Ada Lovelace cancelled.');
      expect(s.social.log, contains('cancel:out-1'));
      expect(s.relationship, _none);
    });

    test('REQUEST_RECEIVED: Accept uses the request id -> FRIEND', () async {
      final s = await _loaded(
        seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
      );

      final r = _success(await s.controller.acceptFriendRequest());

      expect(r.message, 'You and Ada Lovelace are now friends.');
      expect(s.social.log, contains('accept:in-1'));
      expect(s.relationship, _friend);
    });

    test('REQUEST_RECEIVED: Decline uses the request id -> NONE', () async {
      final s = await _loaded(
        seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
      );

      final r = _success(await s.controller.declineFriendRequest());

      expect(r.message, 'Request from Ada Lovelace declined.');
      expect(s.social.log, contains('decline:in-1'));
      expect(s.relationship, _none);
    });

    test('FRIEND: Remove -> NONE', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );

      final r = _success(await s.controller.removeFriend());

      expect(r.message, 'Ada Lovelace removed from your friends.');
      expect(s.social.log, contains('remove:$opponentId'));
      expect(s.relationship, _none);
    });

    for (final (label, seedState)
        in <(String, void Function(FakeSocialRepository))>[
          ('NONE', (_) {}),
          (
            'REQUEST_SENT',
            (s) => s.outgoing.add(
              buildRequest(id: 'o', direction: FriendRequestDirection.outgoing),
            ),
          ),
          ('REQUEST_RECEIVED', (s) => s.incoming.add(buildRequest(id: 'i'))),
          ('FRIEND', (s) => s.friends.add(buildFriend())),
        ]) {
      test('$label: Block -> BLOCKED_BY_YOU', () async {
        final s = await _loaded(seed: seedState);

        final r = _success(await s.controller.blockPlayer());

        expect(r.message, 'Ada Lovelace is blocked.');
        expect(s.social.log, contains('block:$opponentId'));
        expect(s.relationship, _blocked);
      });
    }

    test('BLOCKED_BY_YOU: Unblock -> NONE, restoring nothing', () async {
      final s = await _loaded(
        seed: (social) => social.blocks.add(buildBlocked()),
      );

      final r = _success(await s.controller.unblockPlayer());

      expect(r.message, contains('Friendships and requests are not restored'));
      expect(s.social.log, contains('unblock:$opponentId'));
      expect(s.relationship, _none);
    });
  });

  group('challenge (the existing friend-challenge flow)', () {
    test('a friend is challenged through createChallenge', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );
      expect(s.controller.canChallenge, isTrue);

      final games = await s.controller.loadChallengeGamesForPicker();
      expect(games.games, [testGame]);
      final r = _success(await s.controller.challenge(testGame));

      expect(s.harness.challenges, [
        (gameId: testGame.id, opponentId: opponentId),
      ]);
      expect(r.message, startsWith('Challenge sent to Ada Lovelace'));
    });

    test('a refusal shows the challenge flow\'s message', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );
      s.harness.challengeError = const NetworkException(
        'Not found',
        statusCode: 404,
      );

      final f = _failure(await s.controller.challenge(testGame));

      expect(f.message, 'That player is unavailable right now.');
    });

    test('only a friend can be challenged', () async {
      final s = await _loaded();

      expect(await s.controller.challenge(testGame), isA<SocialActionBusy>());
      expect(s.harness.challenges, isEmpty);
    });

    test('without the challenge flow, challenge is not available', () async {
      final s = await _loaded(
        withChallenge: false,
        seed: (social) => social.friends.add(buildFriend()),
      );

      expect(s.controller.canChallenge, isFalse);
      expect(await s.controller.challenge(testGame), isA<SocialActionBusy>());
    });
  });

  group('failures re-fetch and say what happened', () {
    test('a 409 (already changed) says "This changed - refreshed."', () async {
      final s = await _loaded(
        seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
      );
      // Withdrawn elsewhere after the profile loaded.
      s.social.incoming.clear();

      final f = _failure(await s.controller.acceptFriendRequest());

      expect(f.message, profileChangedMessage);
      expect(f.sessionExpired, isFalse);
      expect(s.social.profileCalls, 2);
      expect(s.relationship, _none);
    });

    test('a 404 says the same and refreshes', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );
      s.social.friends.clear(); // removed elsewhere

      final f = _failure(await s.controller.removeFriend());

      expect(f.message, profileChangedMessage);
      expect(s.relationship, _none);
    });

    test('a 401 is a session-expired failure', () async {
      final s = await _loaded();
      s.social.errors['send'] = const NetworkException(
        'Unauthorized',
        statusCode: 401,
      );

      final f = _failure(await s.controller.sendFriendRequest());

      expect(f.sessionExpired, isTrue);
    });

    test(
      'any other error shows a friendly message and still refreshes',
      () async {
        final s = await _loaded();
        s.social.errors['block'] = const NetworkException(
          'boom',
          statusCode: 500,
        );

        final f = _failure(await s.controller.blockPlayer());

        expect(
          f.message,
          'Something went wrong on our side. Please try again.',
        );
        expect(s.social.profileCalls, 2);
        expect(s.controller.isActing, isFalse);
      },
    );
  });

  group('a 409 that is a refusal, not stale state (review M1)', () {
    test(
      'friend-list limit on Accept: the server reason, not "This changed"',
      () async {
        final s = await _loaded(
          seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
        );
        s.social.errors['accept'] = const NetworkException(
          'Your friend list is full (limit 200)',
          statusCode: 409,
        );

        final f = _failure(await s.controller.acceptFriendRequest());

        expect(f.message, 'Your friend list is full (limit 200)');
        expect(f.message, isNot(profileChangedMessage));
        // Still refreshed, and still the same request to answer.
        expect(s.social.profileCalls, 2);
        expect(
          s.relationship,
          const PlayerRelationship(
            PlayerRelationshipState.requestReceived,
            requestId: 'in-1',
          ),
        );
      },
    );

    test("the other player's full list on Accept: the server reason", () async {
      final s = await _loaded(
        seed: (social) => social.incoming.add(buildRequest(id: 'in-1')),
      );
      s.social.errors['accept'] = const NetworkException(
        'This friend request cannot be accepted',
        statusCode: 409,
      );

      final f = _failure(await s.controller.acceptFriendRequest());

      expect(f.message, 'This friend request cannot be accepted');
    });

    test('pending-request limit on Add friend: the server reason', () async {
      final s = await _loaded();
      s.social.errors['send'] = const NetworkException(
        'You have too many pending friend requests (limit 50)',
        statusCode: 409,
      );

      final f = _failure(await s.controller.sendFriendRequest());

      expect(f.message, 'You have too many pending friend requests (limit 50)');
      expect(s.relationship, _none);
    });

    test(
      'a 409 whose refresh shows a different relationship is stale',
      () async {
        final s = await _loaded();
        // The other player sent a request meanwhile; the server refuses ours
        // with a 409 and the refreshed profile shows their request.
        s.social.incoming.add(buildRequest(id: 'in-2'));
        s.social.errors['send'] = const NetworkException(
          'Conflict',
          statusCode: 409,
        );

        final f = _failure(await s.controller.sendFriendRequest());

        expect(f.message, profileChangedMessage);
        expect(s.relationship.state, PlayerRelationshipState.requestReceived);
      },
    );

    test('a 404 is still always stale', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );
      s.social.errors['remove'] = const NetworkException(
        'Friend not found',
        statusCode: 404,
      );

      final f = _failure(await s.controller.removeFriend());

      expect(f.message, profileChangedMessage);
    });
  });

  group('review L3', () {
    test('a challenge refused with a 409 shows the server reason', () async {
      final s = await _loaded(
        seed: (social) => social.friends.add(buildFriend()),
      );
      s.harness.challengeError = const NetworkException(
        'A challenge to this player is already pending',
        statusCode: 409,
      );

      final f = _failure(await s.controller.challenge(testGame));

      expect(f.message, 'A challenge to this player is already pending');
      expect(f.message, isNot(profileChangedMessage));
      expect(f.sessionExpired, isFalse);
    });

    test(
      'disposing while an action is in flight notifies nothing afterwards',
      () async {
        final harness = FriendsHarness();
        harness.social.directory[_ada.id] = _ada;
        final controller = PlayerProfileController(
          harness.social,
          userId: opponentId,
        );
        await controller.load();
        var notifications = 0;
        controller.addListener(() => notifications++);
        final gate = Completer<void>();
        harness.social.gates['send'] = gate;

        final pending = controller.sendFriendRequest();
        final before = notifications; // the "acting" notification
        controller.dispose();
        gate.complete();
        final result = await pending; // must not throw

        expect(result, isA<SocialActionSuccess>());
        expect(notifications, before);
      },
    );
  });

  group('serialised and fail-closed', () {
    test('a second action while one is in flight does nothing', () async {
      final s = await _loaded();
      final gate = Completer<void>();
      s.social.gates['send'] = gate;

      final first = s.controller.sendFriendRequest();
      expect(s.controller.isActing, isTrue);
      final second = await s.controller.blockPlayer();
      final third = await s.controller.sendFriendRequest();
      gate.complete();
      await first;

      expect(second, isA<SocialActionBusy>());
      expect(third, isA<SocialActionBusy>());
      expect(s.social.callsTo('send'), 1);
      expect(s.social.callsTo('block'), 0);
      expect(s.controller.isActing, isFalse);
    });

    test(
      'an action that does not fit the relationship is never sent',
      () async {
        final s = await _loaded(); // NONE

        expect(
          await s.controller.acceptFriendRequest(),
          isA<SocialActionBusy>(),
        );
        expect(
          await s.controller.cancelFriendRequest(),
          isA<SocialActionBusy>(),
        );
        expect(await s.controller.removeFriend(), isA<SocialActionBusy>());
        expect(await s.controller.unblockPlayer(), isA<SocialActionBusy>());
        expect(s.social.log.where((e) => e.contains(':')), isEmpty);
      },
    );

    test('an unknown relationship allows no action at all', () async {
      final s = await _loaded(
        seed: (social) =>
            social.relationshipOverride = PlayerRelationship.unknown,
      );

      for (final action in [
        s.controller.sendFriendRequest,
        s.controller.cancelFriendRequest,
        s.controller.acceptFriendRequest,
        s.controller.declineFriendRequest,
        s.controller.removeFriend,
        s.controller.blockPlayer,
        s.controller.unblockPlayer,
      ]) {
        expect(await action(), isA<SocialActionBusy>());
      }
      expect(await s.controller.challenge(testGame), isA<SocialActionBusy>());
      expect(s.social.log.where((e) => e.contains(':')), isEmpty);
      expect(s.harness.challenges, isEmpty);
    });

    test('nothing happens before the profile has loaded', () async {
      final harness = FriendsHarness();
      final controller = PlayerProfileController(
        harness.social,
        userId: opponentId,
      );
      addTearDown(controller.dispose);

      expect(await controller.sendFriendRequest(), isA<SocialActionBusy>());
      expect(harness.social.callsTo('send'), 0);
    });
  });
}
