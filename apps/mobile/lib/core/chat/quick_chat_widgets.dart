import 'dart:async';

import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import '../theme/app_radii.dart';
import '../theme/app_spacing.dart';
import 'quick_chat_controller.dart';
import 'quick_chat_models.dart';
import 'quick_chat_scope.dart';

/// Keys for tests.
abstract final class QuickChatKeys {
  static const Key button = Key('quick-chat-button');
  static const Key sheet = Key('quick-chat-sheet');
  static const Key bubble = Key('quick-chat-bubble');
  static Key entry(String id) => Key('quick-chat-entry-$id');
}

/// The status-bar button: a chat icon with an unread count. `null` when the
/// match has no chat scope or chat is not available.
Widget? quickChatButton(BuildContext context) {
  final scope = QuickChatScope.maybeOf(context);
  if (scope == null || !scope.available) return null;
  final unread = scope.controller.unread;
  return IconButton(
    key: QuickChatKeys.button,
    tooltip: 'Quick chat',
    visualDensity: VisualDensity.compact,
    icon: Badge(
      isLabelVisible: unread > 0,
      label: Text(unread > 9 ? '9+' : '$unread'),
      child: const Icon(Icons.chat_bubble_outline, size: 20),
    ),
    onPressed: () => showQuickChatSheet(context, scope),
  );
}

/// Opens the picker. Tapping a message sends it and closes the sheet, so the
/// board is back after one tap.
Future<void> showQuickChatSheet(BuildContext context, QuickChatScope scope) {
  final controller = scope.controller;
  final messenger = ScaffoldMessenger.maybeOf(context);
  controller.markRead();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (sheetContext) => _QuickChatSheet(
      controller: controller,
      nameFor: scope.nameFor,
      onPick: (entry) async {
        Navigator.of(sheetContext).pop();
        await controller.send(entry);
        final error = controller.error;
        if (error != null) {
          messenger
            ?..hideCurrentSnackBar()
            ..showSnackBar(
              SnackBar(
                content: Text(error),
                duration: const Duration(seconds: 2),
              ),
            );
        }
      },
    ),
  );
}

class _QuickChatSheet extends StatelessWidget {
  const _QuickChatSheet({
    required this.controller,
    required this.nameFor,
    required this.onPick,
  });

  final QuickChatController controller;
  final String Function(String userId) nameFor;
  final void Function(QuickChatEntry entry) onPick;

  /// How many recent messages the sheet shows above the picker.
  static const int _recentShown = 4;

  @override
  Widget build(BuildContext context) {
    final maxHeight = MediaQuery.sizeOf(context).height * 0.6;
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final messages = controller.messages;
        final recent = messages.length > _recentShown
            ? messages.sublist(messages.length - _recentShown)
            : messages;
        final enabled = controller.canChat && !controller.sending;
        return ConstrainedBox(
          key: QuickChatKeys.sheet,
          constraints: BoxConstraints(maxHeight: maxHeight),
          child: SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.lg,
                0,
                AppSpacing.lg,
                AppSpacing.lg,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'Quick chat',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  if (recent.isEmpty)
                    const Text(
                      'No messages yet. Pick one to send.',
                      style: TextStyle(color: AppColors.onSurfaceMuted),
                    )
                  else
                    for (final m in recent)
                      Padding(
                        padding: const EdgeInsets.only(bottom: AppSpacing.xs),
                        child: Text.rich(
                          TextSpan(
                            children: [
                              TextSpan(
                                text: '${nameFor(m.senderId)}: ',
                                style: const TextStyle(
                                  color: AppColors.onSurfaceMuted,
                                ),
                              ),
                              TextSpan(text: m.text),
                            ],
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                  for (final category in QuickChatCategory.values)
                    ..._section(context, category, enabled),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  List<Widget> _section(
    BuildContext context,
    QuickChatCategory category,
    bool enabled,
  ) {
    final entries = controller.catalog
        .where((e) => e.category == category)
        .toList();
    if (entries.isEmpty) return const [];
    return [
      const SizedBox(height: AppSpacing.md),
      Text(
        category.label,
        style: Theme.of(
          context,
        ).textTheme.labelMedium?.copyWith(color: AppColors.onSurfaceMuted),
      ),
      const SizedBox(height: AppSpacing.xs),
      Wrap(
        spacing: AppSpacing.sm,
        runSpacing: AppSpacing.xs,
        children: [
          for (final entry in entries)
            ActionChip(
              key: QuickChatKeys.entry(entry.id),
              label: Text(entry.text),
              onPressed: enabled ? () => onPick(entry) : null,
            ),
        ],
      ),
    ];
  }
}

/// Shows each new message from another player as a small bubble for a few
/// seconds. It never takes taps (whatever is underneath stays usable), never
/// stacks up, and never opens anything.
///
/// It sits **inside the app bar's title area**: to the right of the close
/// button, within the toolbar's height. Every game screen puts its
/// `MatchStatusBar` (turn, countdown, chat and report buttons) in the body
/// below the app bar, so the bubble can never cover it or the board (review
/// M1). While it shows, it covers only the game's name. It is scaled down to
/// fit the toolbar at any text size, and a long message is cut short with an
/// ellipsis instead of growing.
class QuickChatBubbleLayer extends StatefulWidget {
  const QuickChatBubbleLayer({super.key, required this.child});

  final Widget child;

  /// How long a bubble stays.
  static const Duration showFor = Duration(seconds: 4);

  @override
  State<QuickChatBubbleLayer> createState() => _QuickChatBubbleLayerState();
}

class _QuickChatBubbleLayerState extends State<QuickChatBubbleLayer> {
  String? _shownId;
  QuickChatMessage? _visible;
  Timer? _hide;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _update();
  }

  void _update() {
    final latest = QuickChatScope.maybeOf(context)?.controller.latestIncoming;
    if (latest == null || latest.id == _shownId) return;
    _shownId = latest.id;
    _visible = latest;
    _hide?.cancel();
    _hide = Timer(QuickChatBubbleLayer.showFor, () {
      if (mounted) setState(() => _visible = null);
    });
  }

  @override
  void dispose() {
    _hide?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scope = QuickChatScope.maybeOf(context);
    final message = _visible;
    final toolbarHeight =
        AppBarTheme.of(context).toolbarHeight ?? kToolbarHeight;
    return Stack(
      children: [
        widget.child,
        Positioned(
          top: MediaQuery.paddingOf(context).top,
          height: toolbarHeight,
          // Clear of the app bar's leading close button (one toolbar-height
          // square, as Material lays it out).
          left: toolbarHeight + AppSpacing.xs,
          right: AppSpacing.sm,
          child: IgnorePointer(
            child: Align(
              alignment: Alignment.centerLeft,
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: message == null || scope == null
                    ? const SizedBox.shrink()
                    : _Bubble(
                        key: ValueKey(message.id),
                        name: scope.nameFor(message.senderId),
                        text: message.text,
                      ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({super.key, required this.name, required this.text});

  final String name;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      liveRegion: true,
      child: LayoutBuilder(
        // Never taller than the toolbar, whatever the text size: scaled down
        // if it would be. Never wider than the space beside the close button:
        // a long message ellipsizes.
        builder: (context, constraints) => FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: _body(constraints.maxWidth),
        ),
      ),
    );
  }

  Widget _body(double maxWidth) {
    return ConstrainedBox(
      constraints: BoxConstraints(maxWidth: maxWidth),
      child: Material(
        key: QuickChatKeys.bubble,
        color: AppColors.surface.withValues(alpha: 0.95),
        elevation: 4,
        borderRadius: BorderRadius.circular(AppRadii.md),
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.md,
            vertical: AppSpacing.sm,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(
                Icons.chat_bubble,
                size: 16,
                color: AppColors.secondary,
              ),
              const SizedBox(width: AppSpacing.sm),
              Flexible(
                child: Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: '$name: ',
                        style: const TextStyle(color: AppColors.onSurfaceMuted),
                      ),
                      TextSpan(
                        text: text,
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
