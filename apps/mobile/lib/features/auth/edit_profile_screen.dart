import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_state.dart';
import '../../core/errors/app_exception.dart';
import '../../core/logging/app_logger.dart';
import '../../core/profile/profile_repository.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/widgets/avatar_presets.dart';
import '../../core/widgets/player_avatar.dart';

/// Stable keys for tests.
abstract final class EditProfileKeys {
  static const Key displayName = ValueKey('edit-profile-display-name');
  static const Key save = ValueKey('edit-profile-save');
  static const Key noAvatar = ValueKey('edit-profile-avatar-none');
  static Key avatar(String key) => ValueKey('edit-profile-avatar-$key');
}

/// Edit your own display name and preset avatar (Phase 14.1 - ADR-031).
/// The server checks everything again; the checks here only spare a round
/// trip. Saving refreshes the signed-in user so every screen shows the change.
class EditProfileScreen extends StatefulWidget {
  const EditProfileScreen({
    super.key,
    required this.authController,
    required this.profileRepository,
  });

  final AuthController authController;
  final ProfileRepository profileRepository;

  @override
  State<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends State<EditProfileScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  String? _avatarKey;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final state = widget.authController.state;
    final user = state is AuthAuthenticated ? state.user : null;
    _name = TextEditingController(text: user?.displayName ?? '');
    _avatarKey = avatarPresetFor(user?.avatarKey)?.key;
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  /// A quick local check mirroring the server's length rule; the server
  /// decides the rest (allowed characters, reserved names).
  String? _validateName(String? value) {
    final name = (value ?? '').trim().replaceAll(RegExp(r'\s+'), ' ');
    if (name.isEmpty) return null;
    final length = name.runes.length;
    if (length < 2 || length > 30) {
      return 'Use 2 to 30 characters, or leave it empty';
    }
    return null;
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.profileRepository.updateOwnProfile(
        displayName: _name.text,
        avatarKey: _avatarKey,
      );
      // Saved. Refreshing the signed-in user is best-effort: a failure here
      // must not report the save itself as failed.
      try {
        await widget.authController.refreshUser();
      } catch (e) {
        AppLogger.instance.warning('Profile saved; user refresh failed: $e');
      }
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Profile saved')));
      if (context.canPop()) context.pop();
    } catch (e) {
      if (!mounted) return;
      setState(
        () => _error = e is AppException
            ? e.message
            : 'Could not save your profile. Please try again.',
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.authController.state;
    final username = state is AuthAuthenticated ? state.user.username : '';
    final textTheme = Theme.of(context).textTheme;
    final preview = _name.text.trim().isEmpty ? username : _name.text.trim();

    return Scaffold(
      appBar: AppBar(title: const Text('Edit profile')),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(AppSpacing.xl),
            children: [
              Center(
                child: PlayerAvatar(
                  name: preview,
                  avatarKey: _avatarKey,
                  radius: 40,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              Center(child: Text(preview, style: textTheme.titleLarge)),
              Center(child: Text('@$username', style: textTheme.bodySmall)),
              const SizedBox(height: AppSpacing.xl),
              TextFormField(
                key: EditProfileKeys.displayName,
                controller: _name,
                maxLength: 30,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(
                  labelText: 'Display name',
                  helperText:
                      'Shown to other players instead of your username. '
                      "Letters, numbers, spaces and . _ - ' only.",
                  helperMaxLines: 3,
                ),
                validator: _validateName,
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text('Avatar', style: textTheme.titleMedium),
              const SizedBox(height: AppSpacing.sm),
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                children: [
                  _AvatarChoice(
                    key: EditProfileKeys.noAvatar,
                    label: 'Initials',
                    selected: _avatarKey == null,
                    onTap: () => setState(() => _avatarKey = null),
                    child: PlayerAvatar(name: preview, radius: 22),
                  ),
                  for (final preset in avatarPresets)
                    _AvatarChoice(
                      key: EditProfileKeys.avatar(preset.key),
                      label: preset.label,
                      selected: _avatarKey == preset.key,
                      onTap: () => setState(() => _avatarKey = preset.key),
                      child: PlayerAvatar(
                        name: preview,
                        avatarKey: preset.key,
                        radius: 22,
                      ),
                    ),
                ],
              ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.lg),
                Text(_error!, style: const TextStyle(color: AppColors.error)),
              ],
              const SizedBox(height: AppSpacing.xl),
              FilledButton(
                key: EditProfileKeys.save,
                onPressed: _saving ? null : _save,
                style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                child: Text(_saving ? 'Saving...' : 'Save'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _AvatarChoice extends StatelessWidget {
  const _AvatarChoice({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    required this.child,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      label: '$label avatar',
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        customBorder: const CircleBorder(),
        child: Container(
          padding: const EdgeInsets.all(3),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(
              color: selected ? AppColors.secondary : Colors.transparent,
              width: 3,
            ),
          ),
          child: child,
        ),
      ),
    );
  }
}
