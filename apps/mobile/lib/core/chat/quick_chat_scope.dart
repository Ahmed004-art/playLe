import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import 'quick_chat_controller.dart';

/// Makes quick chat available inside a match (Phase 14.6 - ADR-036).
///
/// `MatchScreen` wraps whichever game screen it shows in this scope, and the
/// shared `MatchStatusBar` - which every game already shows - offers a chat
/// button when it finds one, as it does for reporting (ADR-035). No game
/// screen changes, and a status bar outside a scope looks exactly as before.
class QuickChatScope extends InheritedNotifier<QuickChatController> {
  const QuickChatScope({
    super.key,
    required QuickChatController controller,
    required this.matchActive,
    required this.names,
    required super.child,
  }) : super(notifier: controller);

  /// Whether the match is in progress, as last loaded. Chat is hidden as soon
  /// as this turns false, before the server is even asked again.
  final bool matchActive;

  /// Players' names as the server gave them, by user id.
  final Map<String, String> names;

  QuickChatController get controller => notifier!;

  /// Whether to offer sending at all.
  bool get available => matchActive && controller.canChat;

  String nameFor(String userId) =>
      userId == controller.myUserId ? 'You' : names[userId] ?? 'A player';

  static QuickChatScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<QuickChatScope>();

  @override
  bool updateShouldNotify(covariant QuickChatScope oldWidget) =>
      super.updateShouldNotify(oldWidget) ||
      matchActive != oldWidget.matchActive ||
      !mapEquals(names, oldWidget.names);
}
