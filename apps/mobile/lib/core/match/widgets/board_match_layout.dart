import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../theme/app_spacing.dart';

/// The layout shared by square-board games (Tic-Tac-Toe, Checkers): status and
/// controls ([header]), the [board], and results ([footer]).
///
/// The board is never squeezed to fit whatever height is left over: on a small
/// phone, at a large text size, or once a result banner appears, the page
/// scrolls instead, so the board keeps a tappable size and every button stays
/// reachable.
///
/// - Portrait: header, then the board at the full width (capped at
///   [maxBoardSide] on tablets), then the footer. When there is spare height,
///   the board sits between the two.
/// - Landscape (noticeably wider than tall): the board on the left, as large
///   as the height allows, and the header and footer in a scrollable panel on
///   the right.
class BoardMatchLayout extends StatelessWidget {
  const BoardMatchLayout({
    super.key,
    required this.header,
    required this.board,
    required this.footer,
    this.maxBoardSide = 480,
  });

  final List<Widget> header;
  final Widget board;
  final List<Widget> footer;
  final double maxBoardSide;

  /// Wider than tall by at least this ratio counts as landscape.
  static const double landscapeRatio = 1.2;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth > constraints.maxHeight * landscapeRatio) {
          final side = math.min(
            maxBoardSide,
            math.min(constraints.maxHeight, constraints.maxWidth * 0.6),
          );
          return Row(
            children: [
              SizedBox.square(dimension: side, child: board),
              const SizedBox(width: AppSpacing.xl),
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      ...header,
                      if (footer.isNotEmpty) ...[
                        const SizedBox(height: AppSpacing.lg),
                        ...footer,
                      ],
                    ],
                  ),
                ),
              ),
            ],
          );
        }

        final side = math.min(constraints.maxWidth, maxBoardSide);
        return SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(mainAxisSize: MainAxisSize.min, children: header),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.lg),
                  child: SizedBox.square(dimension: side, child: board),
                ),
                Column(mainAxisSize: MainAxisSize.min, children: footer),
              ],
            ),
          ),
        );
      },
    );
  }
}
