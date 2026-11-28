import 'package:flutter/material.dart';

/// One preset avatar: a built-in icon on a colour. No images, uploads or
/// storage (Phase 14.1 - ADR-031).
class AvatarPreset {
  const AvatarPreset(this.key, this.label, this.icon, this.color);

  final String key;
  final String label;
  final IconData icon;
  final Color color;
}

/// The preset avatars, in display order. The keys mirror the API's
/// `AVATAR_PRESETS` (`apps/api/src/users/profile-rules.ts`); the server
/// rejects any other key.
const List<AvatarPreset> avatarPresets = [
  AvatarPreset('star', 'Star', Icons.star_rounded, Color(0xFFFFB300)),
  AvatarPreset('bolt', 'Bolt', Icons.bolt_rounded, Color(0xFFFFD600)),
  AvatarPreset('rocket', 'Rocket', Icons.rocket_launch, Color(0xFF7C4DFF)),
  AvatarPreset('crown', 'Crown', Icons.workspace_premium, Color(0xFFFFA000)),
  AvatarPreset('football', 'Football', Icons.sports_soccer, Color(0xFF43A047)),
  AvatarPreset('fire', 'Fire', Icons.local_fire_department, Color(0xFFF4511E)),
  AvatarPreset('diamond', 'Diamond', Icons.diamond, Color(0xFF00ACC1)),
  AvatarPreset('leaf', 'Leaf', Icons.eco, Color(0xFF7CB342)),
  AvatarPreset('moon', 'Moon', Icons.nightlight_round, Color(0xFF5C6BC0)),
  AvatarPreset('sun', 'Sun', Icons.wb_sunny, Color(0xFFFB8C00)),
  AvatarPreset('music', 'Music', Icons.music_note, Color(0xFFD81B60)),
  AvatarPreset(
    'controller',
    'Controller',
    Icons.sports_esports,
    Color(0xFF1E88E5),
  ),
];

/// The preset for [key], or `null` for none or an unknown key.
AvatarPreset? avatarPresetFor(String? key) {
  if (key == null) return null;
  for (final preset in avatarPresets) {
    if (preset.key == key) return preset;
  }
  return null;
}
