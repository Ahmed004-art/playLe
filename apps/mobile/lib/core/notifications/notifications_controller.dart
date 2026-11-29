import 'dart:async';

import 'package:flutter/foundation.dart';

import '../logging/app_logger.dart';
import '../network/websocket_client.dart';
import 'notification_models.dart';
import 'notification_repository.dart';

/// The unread badge and app-wide alerts (Phase 14.3 - ADR-033), for the
/// whole signed-in session. The server is the source of truth: the count
/// comes from it (on [start], with every `notification:new` push, and after
/// marking read), never from local guesses.
class NotificationsController extends ChangeNotifier {
  NotificationsController(this._repository, this._webSocketClient);

  final NotificationRepository _repository;
  final WebSocketClient _webSocketClient;
  final _alerts = StreamController<AppNotification>.broadcast();
  void Function()? _unsubscribe;
  void Function()? _unsubscribeConnected;

  /// Kinds that go to the inbox and badge but get no pop-up, because the app
  /// already takes the player into the match when they happen (Phase 14.3.1).
  /// Not CHALLENGE_ACCEPTED: nothing takes the challenger into the match, so
  /// the pop-up is how they learn it started.
  static const silentKinds = {'MATCH_FOUND'};

  int _unreadCount = 0;
  int get unreadCount => _unreadCount;

  /// Each notification pushed while the app is open that deserves an in-app
  /// alert (not [silentKinds]).
  Stream<AppNotification> get alerts => _alerts.stream;

  /// Call when a session starts. Idempotent.
  Future<void> start() async {
    _unsubscribe ??= _webSocketClient.on('notification:new', _onPush);
    // The server sends `connected` each time a socket (re)authenticates:
    // catch up on anything pushed while the connection was down.
    _unsubscribeConnected ??= _webSocketClient.on(
      'connected',
      (_) => refreshCount(),
    );
    await refreshCount();
  }

  /// Call when the session ends: forget the count, stop listening.
  void stop() {
    _unsubscribe?.call();
    _unsubscribe = null;
    _unsubscribeConnected?.call();
    _unsubscribeConnected = null;
    _setCount(0);
  }

  Future<void> refreshCount() async {
    try {
      _setCount(await _repository.unreadCount());
    } catch (e) {
      AppLogger.instance.warning('Could not load the unread count: $e');
    }
  }

  Future<void> markRead(AppNotification notification) async {
    if (notification.read) return;
    await _repository.markRead(notification.id);
    await refreshCount();
  }

  Future<void> markAllRead() async {
    await _repository.markAllRead();
    _setCount(0);
  }

  void _onPush(dynamic data) {
    if (data is! Map) return;
    final count = data['unreadCount'];
    if (count is int) _setCount(count);
    final raw = data['notification'];
    if (raw is Map<String, dynamic>) {
      try {
        final notification = AppNotification.fromJson(raw);
        if (!silentKinds.contains(notification.kind)) {
          _alerts.add(notification);
        }
      } catch (e) {
        AppLogger.instance.warning('Ignoring a malformed notification: $e');
      }
    }
  }

  void _setCount(int count) {
    if (count == _unreadCount) return;
    _unreadCount = count;
    notifyListeners();
  }

  @override
  void dispose() {
    _unsubscribe?.call();
    _unsubscribeConnected?.call();
    _alerts.close();
    super.dispose();
  }
}
