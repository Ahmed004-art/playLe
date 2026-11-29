import 'package:flutter/material.dart';

import '../../core/betting/betting_models.dart';
import '../../core/theme/app_colors.dart';
import '../../core/wallet/money_format.dart';

/// Colour, icon and amount text for a betting outcome, shared by the history
/// list and the match detail so the two always read the same.
Color bettingOutcomeColor(BettingOutcome outcome) {
  switch (outcome) {
    case BettingOutcome.win:
      return AppColors.secondary;
    case BettingOutcome.loss:
      return AppColors.error;
    case BettingOutcome.pending:
      return AppColors.primary;
    case BettingOutcome.draw:
    case BettingOutcome.refund:
    case BettingOutcome.cancelled:
    case BettingOutcome.free:
    case BettingOutcome.unresolved:
      return AppColors.onSurfaceMuted;
  }
}

IconData bettingOutcomeIcon(BettingOutcome outcome) {
  switch (outcome) {
    case BettingOutcome.win:
      return Icons.emoji_events;
    case BettingOutcome.loss:
      return Icons.trending_down;
    case BettingOutcome.draw:
      return Icons.horizontal_rule;
    case BettingOutcome.refund:
      return Icons.undo;
    case BettingOutcome.cancelled:
      return Icons.block;
    case BettingOutcome.free:
      return Icons.sports_esports;
    case BettingOutcome.pending:
      return Icons.hourglass_empty;
    case BettingOutcome.unresolved:
      return Icons.help_outline;
  }
}

/// The amount shown at the end of a history row: the net result once
/// settled, the stake while pending, "Free" for free play. Never an amount
/// the records do not hold.
String bettingRowAmount(BettingOutcome outcome, BettingFinancials? f) {
  if (f == null) return 'Free';
  final net = f.netAmountMinor;
  if (net != null) return formatSignedMinorAmount(net, currency: f.currency);
  if (outcome == BettingOutcome.pending) {
    return stakeDescription(f);
  }
  return '-';
}

/// The player's stake, saying whether it was actually taken: "Le 10.00
/// staked" once held, "Le 10.00 stake (not yet taken)" before (review L1).
String stakeDescription(BettingFinancials f) {
  final amount = formatMinorAmount(f.stakeAmountMinor, currency: f.currency);
  return f.stakeHeld ? '$amount staked' : '$amount stake (not yet taken)';
}
