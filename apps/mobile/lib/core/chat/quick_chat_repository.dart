import '../network/api_client.dart';
import 'quick_chat_models.dart';

/// Phase 14.6 (ADR-036). Failures are `NetworkException`s with the HTTP
/// status: 403 (no longer playing - eliminated), 404 (not your match), 409
/// (the match is not in progress), 429 (too many messages).
abstract class QuickChatRepository {
  Future<QuickChatView> getChat(String matchId);

  /// Sends catalog message [messageId]. Retrying with the same
  /// [clientMessageId] never sends it twice.
  Future<QuickChatMessage> send(
    String matchId, {
    required String messageId,
    required String clientMessageId,
  });
}

class HttpQuickChatRepository implements QuickChatRepository {
  const HttpQuickChatRepository({required this.apiClient});

  final ApiClient apiClient;

  @override
  Future<QuickChatView> getChat(String matchId) async {
    final res = await apiClient.get<Map<String, dynamic>>(
      '/matches/$matchId/chat',
    );
    return QuickChatView.fromJson(res.data ?? const {});
  }

  @override
  Future<QuickChatMessage> send(
    String matchId, {
    required String messageId,
    required String clientMessageId,
  }) async {
    final res = await apiClient.post<Map<String, dynamic>>(
      '/matches/$matchId/chat',
      data: {'messageId': messageId, 'clientMessageId': clientMessageId},
    );
    final message = QuickChatMessage.tryFromJson(res.data);
    if (message == null) {
      throw const FormatException('Unexpected quick-chat response');
    }
    return message;
  }
}
