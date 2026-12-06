import 'package:flutter/foundation.dart';

import '../errors/app_exception.dart';
import '../logging/app_logger.dart';
import '../network/websocket_client.dart';
import '../utils/uuid.dart';
import 'quick_chat_models.dart';
import 'quick_chat_repository.dart';

/// The `match:chat` push (ADR-036): one message, sent to each recipient's own
/// connection. Its `matchId` says which match it belongs to.
const String quickChatEvent = 'match:chat';

/// Owns one match's quick chat (Phase 14.6 - ADR-036).
///
/// - Loads the catalog, whether the player may chat, and recent messages from
///   `GET /matches/:id/chat`, and again whenever the socket (re)connects or
///   the match changes (a player eliminated, the match ending), so missed
///   messages are caught up and `canChat` follows the server.
/// - Shows a `match:chat` push only if it is for this match, and every
///   message at most once (by its server id), however it arrived.
/// - Sends by catalog id only. A send that failed without a reply is retried
///   once with the same key, which the server de-duplicates.
class QuickChatController extends ChangeNotifier {
  QuickChatController({
    required this.repository,
    required this.webSocketClient,
    required this.matchId,
    required this.myUserId,
  });

  final QuickChatRepository repository;
  final WebSocketClient webSocketClient;
  final String matchId;
  final String myUserId;

  /// The most messages kept; older ones drop off.
  static const int maxMessages = 30;

  final List<void Function()> _unsubscribers = [];
  final Set<String> _seen = {};
  bool _disposed = false;

  bool _loadedOnce = false;

  List<QuickChatEntry> _catalog = const [];
  List<QuickChatEntry> get catalog => _catalog;

  bool _canChat = false;

  /// Whether the server lets this player chat right now.
  bool get canChat => _canChat;

  final List<QuickChatMessage> _messages = [];

  /// Recent messages, oldest first.
  List<QuickChatMessage> get messages => List.unmodifiable(_messages);

  int _unread = 0;

  /// Messages from other players since the chat was last opened.
  int get unread => _unread;

  QuickChatMessage? _latestIncoming;

  /// The newest message from another player, for the passing bubble.
  QuickChatMessage? get latestIncoming => _latestIncoming;

  bool _sending = false;
  bool get sending => _sending;

  String? _error;

  /// Why the last send failed, if it did. Cleared by the next send.
  String? get error => _error;

  void start() {
    _unsubscribers
      ..add(webSocketClient.on(quickChatEvent, _onPush))
      // The server sends `connected` after every (re)connection.
      ..add(webSocketClient.on('connected', (_) => load()));
    for (final event in ['match:state', 'match:completed']) {
      _unsubscribers.add(
        webSocketClient.on(event, (data) {
          if (data is Map && data['matchId'] == matchId) load();
        }),
      );
    }
    load();
  }

  /// Catches up from the server. A failure keeps what is already shown.
  Future<void> load() async {
    try {
      final view = await repository.getChat(matchId);
      if (_disposed) return;
      _catalog = view.catalog;
      _canChat = view.canChat;
      // Messages caught up after the first load were missed while away:
      // they count as unread, but get no bubble.
      for (final m in view.messages) {
        _add(m, unread: _loadedOnce);
      }
      _loadedOnce = true;
      _notify();
    } catch (e) {
      AppLogger.instance.warning('Failed to load quick chat $matchId: $e');
    }
  }

  /// Sends [entry]. Never throws: a failure is reported through [error].
  Future<void> send(QuickChatEntry entry) async {
    if (_sending || !_canChat) return;
    _sending = true;
    _error = null;
    _notify();
    final clientMessageId = generateUuidV4();
    try {
      QuickChatMessage message;
      try {
        message = await repository.send(
          matchId,
          messageId: entry.id,
          clientMessageId: clientMessageId,
        );
      } on NetworkException catch (e) {
        // No reply at all: it may or may not have arrived. The same key
        // makes the retry safe.
        if (e.statusCode != null) rethrow;
        message = await repository.send(
          matchId,
          messageId: entry.id,
          clientMessageId: clientMessageId,
        );
      }
      _add(message);
    } on NetworkException catch (e) {
      switch (e.statusCode) {
        case 403 || 404 || 409:
          _canChat = false;
          _error = 'Chat is not available in this match.';
        case 429:
          _error = 'You are sending messages too quickly.';
        default:
          _error = 'Could not send. Check your connection.';
      }
    } catch (_) {
      _error = 'Could not send. Check your connection.';
    } finally {
      _sending = false;
      _notify();
    }
  }

  void markRead() {
    if (_unread == 0) return;
    _unread = 0;
    _notify();
  }

  void _onPush(dynamic data) {
    final message = QuickChatMessage.tryFromJson(data);
    if (message == null || message.matchId != matchId) return;
    if (_add(message, unread: true, bubble: true)) _notify();
  }

  /// Adds [message] unless already shown. Returns whether it was new.
  bool _add(
    QuickChatMessage message, {
    bool unread = false,
    bool bubble = false,
  }) {
    if (message.matchId != matchId || !_seen.add(message.id)) return false;
    _messages
      ..add(message)
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    while (_messages.length > maxMessages) {
      _messages.removeAt(0);
    }
    if (message.senderId != myUserId) {
      if (unread) _unread++;
      if (bubble) _latestIncoming = message;
    }
    return true;
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    for (final unsubscribe in _unsubscribers) {
      unsubscribe();
    }
    _unsubscribers.clear();
    super.dispose();
  }
}
