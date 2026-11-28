import 'package:flutter/material.dart';

/// The catalog icon for each game, by the server's `Game.iconKey` (Phase
/// 14.1). Built-in Material icons only - no image assets. An unknown key (a
/// game added on the server before the app knows it) gets a generic icon.
const Map<String, IconData> _gameIcons = {
  'tic_tac_toe': Icons.grid_3x3_rounded,
  'checkers': Icons.grid_on_rounded,
  'dice': Icons.casino_rounded,
  'penalty_shootout': Icons.sports_soccer,
  'ice_hockey': Icons.sports_hockey,
  'find_the_marble': Icons.radio_button_checked,
  'ludo': Icons.grid_view_rounded,
};

IconData gameIconFor(String? iconKey) =>
    _gameIcons[iconKey] ?? Icons.sports_esports;
