import 'dart:async';

import 'package:playle_mobile/core/chat/quick_chat_models.dart';
import 'package:playle_mobile/core/chat/quick_chat_repository.dart';

const quickChatTestMatch = 'match-1';
const quickChatTestMe = 'user-1';
const quickChatTestOpponent = 'user-2';

/// A catalog as the server sends it, plus one entry in a category this
/// version of the app does not know (which must be left out).
const quickChatTestCatalog = [
  {'id': 'hello', 'category': 'FRIENDLY', 'text': 'Hello!'},
  {'id': 'good_luck', 'category': 'FRIENDLY', 'text': 'Good luck!'},
  {'id': 'bring_it_on', 'category': 'COMPETITIVE', 'text': 'Bring it on!'},
  {'id': 'thinking', 'category': 'NEUTRAL', 'text': 'Let me think...'},
  {'id': 'nice_move', 'category': 'REACTION', 'text': 'Nice move!'},
  {'id': 'future', 'category': 'SOMETHING_NEW', 'text': 'Unknown category'},
];

final _base = DateTime.utc(2026, 11, 30, 10);
var _seq = 0;

/// A message as the server sends it (push or history).
Map<String, dynamic> quickChatMessageJson({
  String? id,
  String matchId = quickChatTestMatch,
  String sender = quickChatTestOpponent,
  String messageId = 'nice_move',
  String text = 'Nice move!',
  int second = 0,
}) => {
  'id': id ?? 'msg-${_seq++}',
  'matchId': matchId,
  'senderId': sender,
  'messageId': messageId,
  'category': 'REACTION',
  'text': text,
  'createdAt': _base.add(Duration(seconds: second)).toIso8601String(),
};

class QuickChatSend {
  const QuickChatSend(this.matchId, this.messageId, this.clientMessageId);
  final String matchId;
  final String messageId;
  final String clientMessageId;
}

/// Serves [history] while [canChat], and answers sends like the server.
class FakeQuickChatRepository implements QuickChatRepository {
  bool canChat = true;
  List<Map<String, dynamic>> history = [];
  int loads = 0;
  final List<QuickChatSend> sends = [];

  /// Errors thrown by successive sends, in order (then sends succeed).
  final List<Object> sendErrors = [];

  /// When set, sends wait for it.
  Completer<void>? gate;

  @override
  Future<QuickChatView> getChat(String matchId) async {
    loads++;
    return QuickChatView.fromJson({
      'matchId': matchId,
      'canChat': canChat,
      'catalog': quickChatTestCatalog,
      'messages': canChat ? history : const [],
    });
  }

  @override
  Future<QuickChatMessage> send(
    String matchId, {
    required String messageId,
    required String clientMessageId,
  }) async {
    sends.add(QuickChatSend(matchId, messageId, clientMessageId));
    final g = gate;
    if (g != null) await g.future;
    if (sendErrors.isNotEmpty) throw sendErrors.removeAt(0);
    final entry = quickChatTestCatalog.firstWhere((e) => e['id'] == messageId);
    return QuickChatMessage.tryFromJson(
      quickChatMessageJson(
        id: 'sent-$clientMessageId',
        matchId: matchId,
        sender: quickChatTestMe,
        messageId: messageId,
        text: entry['text']!,
        second: 100 + sends.length,
      ),
    )!;
  }
}
