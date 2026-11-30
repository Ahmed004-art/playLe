// Phase 14.6 (ADR-036): in-game quick chat. Players pick a message from a
// catalog the server sends; the app never sends or shows text of its own.

/// The catalog's categories, in the order the picker shows them.
enum QuickChatCategory {
  friendly('FRIENDLY', 'Friendly'),
  competitive('COMPETITIVE', 'Competitive'),
  neutral('NEUTRAL', 'Neutral'),
  reaction('REACTION', 'Reactions');

  const QuickChatCategory(this.apiValue, this.label);

  final String apiValue;
  final String label;

  /// `null` for a category this version of the app does not know.
  static QuickChatCategory? fromApi(Object? value) {
    for (final c in values) {
      if (c.apiValue == value) return c;
    }
    return null;
  }
}

/// One message players can send.
class QuickChatEntry {
  const QuickChatEntry({
    required this.id,
    required this.category,
    required this.text,
  });

  final String id;
  final QuickChatCategory category;
  final String text;

  /// `null` for an entry this version cannot show (unknown category).
  static QuickChatEntry? tryFromJson(Map<String, dynamic> json) {
    final category = QuickChatCategory.fromApi(json['category']);
    final id = json['id'];
    final text = json['text'];
    if (category == null || id is! String || text is! String) return null;
    return QuickChatEntry(id: id, category: category, text: text);
  }
}

/// A message sent in a match. [text] is the server's catalog text.
class QuickChatMessage {
  const QuickChatMessage({
    required this.id,
    required this.matchId,
    required this.senderId,
    required this.messageId,
    required this.text,
    required this.createdAt,
  });

  final String id;
  final String matchId;
  final String senderId;
  final String messageId;
  final String text;
  final DateTime createdAt;

  /// `null` for a malformed payload, which is then ignored.
  static QuickChatMessage? tryFromJson(Object? json) {
    if (json is! Map) return null;
    final id = json['id'];
    final matchId = json['matchId'];
    final senderId = json['senderId'];
    final messageId = json['messageId'];
    final text = json['text'];
    final createdAt = DateTime.tryParse('${json['createdAt']}');
    if (id is! String ||
        matchId is! String ||
        senderId is! String ||
        messageId is! String ||
        text is! String ||
        createdAt == null) {
      return null;
    }
    return QuickChatMessage(
      id: id,
      matchId: matchId,
      senderId: senderId,
      messageId: messageId,
      text: text,
      createdAt: createdAt,
    );
  }
}

/// `GET /matches/:id/chat`.
class QuickChatView {
  const QuickChatView({
    required this.canChat,
    required this.catalog,
    required this.messages,
  });

  factory QuickChatView.fromJson(Map<String, dynamic> json) {
    return QuickChatView(
      canChat: json['canChat'] == true,
      catalog: [
        for (final e in (json['catalog'] as List? ?? const []))
          if (e is Map<String, dynamic>) ?QuickChatEntry.tryFromJson(e),
      ],
      messages: [
        for (final m in (json['messages'] as List? ?? const []))
          ?QuickChatMessage.tryFromJson(m),
      ],
    );
  }

  final bool canChat;
  final List<QuickChatEntry> catalog;
  final List<QuickChatMessage> messages;
}
