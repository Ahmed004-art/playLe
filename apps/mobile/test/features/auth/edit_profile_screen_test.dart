import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:playle_mobile/core/auth/app_user.dart';
import 'package:playle_mobile/core/auth/auth_controller.dart';
import 'package:playle_mobile/core/errors/app_exception.dart';
import 'package:playle_mobile/core/profile/profile_repository.dart';
import 'package:playle_mobile/core/widgets/avatar_presets.dart';
import 'package:playle_mobile/features/auth/edit_profile_screen.dart';

import '../../core/auth/fake_auth_repository.dart';

class _FakeProfileRepository implements ProfileRepository {
  final calls = <(String, String?)>[];
  AppException? error;

  @override
  Future<OwnProfile> updateOwnProfile({
    required String displayName,
    required String? avatarKey,
  }) async {
    calls.add((displayName, avatarKey));
    final e = error;
    if (e != null) throw e;
    return OwnProfile(
      id: testUser.id,
      username: testUser.username,
      displayName: displayName.trim().isEmpty ? null : displayName.trim(),
      avatarKey: avatarKey,
    );
  }
}

const _signedIn = AppUser(
  id: 'user-1',
  email: 'player@example.com',
  username: 'playerone',
  role: 'USER',
  status: 'ACTIVE',
  displayName: 'Player One',
  avatarKey: 'moon',
);

Future<(AuthController, FakeAuthRepository)> _signIn() async {
  final repo = FakeAuthRepository()..sessionToRestore = _signedIn;
  final auth = AuthController(repo);
  await auth.bootstrap();
  return (auth, repo);
}

Widget _wrap(
  AuthController auth,
  ProfileRepository profiles, {
  double textScale = 1.0,
}) {
  return MaterialApp(
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: EditProfileScreen(
          authController: auth,
          profileRepository: profiles,
        ),
      ),
    ),
  );
}

Future<void> _tapSave(WidgetTester tester) async {
  await tester.scrollUntilVisible(
    find.byKey(EditProfileKeys.save),
    100,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.tap(find.byKey(EditProfileKeys.save));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('starts from the current display name and avatar', (
    tester,
  ) async {
    final (auth, _) = await _signIn();
    final profiles = _FakeProfileRepository();
    await tester.pumpWidget(_wrap(auth, profiles));

    expect(find.widgetWithText(TextFormField, 'Player One'), findsOneWidget);
    expect(find.text('@playerone'), findsOneWidget);
    expect(find.bySemanticsLabel('Moon avatar'), findsOneWidget);
    // Saving without changes keeps the current choice.
    await _tapSave(tester);
    expect(profiles.calls, [('Player One', 'moon')]);
  });

  testWidgets('offers every preset avatar plus initials', (tester) async {
    final (auth, _) = await _signIn();
    await tester.pumpWidget(_wrap(auth, _FakeProfileRepository()));
    expect(find.byKey(EditProfileKeys.noAvatar), findsOneWidget);
    for (final preset in avatarPresets) {
      expect(find.byKey(EditProfileKeys.avatar(preset.key)), findsOneWidget);
    }
  });

  testWidgets('saves the new name and avatar, then refreshes the user', (
    tester,
  ) async {
    final (auth, authRepo) = await _signIn();
    authRepo.userToReturnFromFetch = const AppUser(
      id: 'user-1',
      email: 'player@example.com',
      username: 'playerone',
      role: 'USER',
      status: 'ACTIVE',
      displayName: 'Ama Kamara',
      avatarKey: 'rocket',
    );
    final profiles = _FakeProfileRepository();
    await tester.pumpWidget(_wrap(auth, profiles));

    await tester.enterText(
      find.byKey(EditProfileKeys.displayName),
      'Ama Kamara',
    );
    await tester.scrollUntilVisible(
      find.byKey(EditProfileKeys.avatar('rocket')),
      100,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.byKey(EditProfileKeys.avatar('rocket')));
    await tester.pump();
    await _tapSave(tester);

    expect(profiles.calls, [('Ama Kamara', 'rocket')]);
    expect(find.text('Profile saved'), findsOneWidget);
  });

  testWidgets('a saved profile is reported saved even if the refresh fails', (
    tester,
  ) async {
    final (auth, authRepo) = await _signIn();
    authRepo.nextError = const NetworkException('offline');
    final profiles = _FakeProfileRepository();
    await tester.pumpWidget(_wrap(auth, profiles));

    await tester.enterText(find.byKey(EditProfileKeys.displayName), 'New Name');
    await _tapSave(tester);

    expect(profiles.calls, [('New Name', 'moon')]);
    expect(find.text('Profile saved'), findsOneWidget);
    expect(find.text('offline'), findsNothing);
  });

  testWidgets('choosing initials sends no avatar; a blank name clears it', (
    tester,
  ) async {
    final (auth, _) = await _signIn();
    final profiles = _FakeProfileRepository();
    await tester.pumpWidget(_wrap(auth, profiles));

    await tester.enterText(find.byKey(EditProfileKeys.displayName), '');
    await tester.tap(find.byKey(EditProfileKeys.noAvatar));
    await tester.pump();
    await _tapSave(tester);

    expect(profiles.calls, [('', null)]);
  });

  testWidgets('a name of the wrong length is caught before saving', (
    tester,
  ) async {
    final (auth, _) = await _signIn();
    final profiles = _FakeProfileRepository();
    await tester.pumpWidget(_wrap(auth, profiles));

    await tester.enterText(find.byKey(EditProfileKeys.displayName), 'A');
    await _tapSave(tester);

    expect(profiles.calls, isEmpty);
    expect(
      find.text('Use 2 to 30 characters, or leave it empty'),
      findsOneWidget,
    );
  });

  testWidgets('shows the server\'s reason when a name is refused', (
    tester,
  ) async {
    final (auth, _) = await _signIn();
    final profiles = _FakeProfileRepository()
      ..error = const NetworkException(
        'That display name is reserved',
        statusCode: 400,
      );
    await tester.pumpWidget(_wrap(auth, profiles));

    await tester.enterText(find.byKey(EditProfileKeys.displayName), 'Admin');
    await _tapSave(tester);

    expect(find.text('That display name is reserved'), findsOneWidget);
    expect(find.text('Profile saved'), findsNothing);
  });

  group('device configurations', () {
    const devices = {
      'small phone 320x568': Size(320, 568),
      'phone landscape 844x390': Size(844, 390),
      'tablet portrait 768x1024': Size(768, 1024),
    };
    for (final MapEntry(key: name, value: size) in devices.entries) {
      for (final scale in const [1.0, 2.0]) {
        testWidgets('$name @${scale}x: every control reachable', (
          tester,
        ) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final (auth, _) = await _signIn();
          await tester.pumpWidget(
            _wrap(auth, _FakeProfileRepository(), textScale: scale),
          );
          expect(tester.takeException(), isNull);
          final last = find.byKey(
            EditProfileKeys.avatar(avatarPresets.last.key),
          );
          // The form scrolls and builds lazily at large text sizes.
          final scrollable = find.byType(Scrollable).first;
          await tester.scrollUntilVisible(last, 100, scrollable: scrollable);
          await tester.pumpAndSettle();
          expect(last.hitTestable(), findsOneWidget);
          final save = find.byKey(EditProfileKeys.save);
          await tester.scrollUntilVisible(save, 100, scrollable: scrollable);
          await tester.pumpAndSettle();
          expect(save.hitTestable(), findsOneWidget);
          expect(tester.takeException(), isNull);
        });
      }
    }
  });
}
